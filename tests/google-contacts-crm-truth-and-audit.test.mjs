import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildGuestCallerIdContactData,
  buildGooglePersonPayload,
  getProtectedInternalContacts,
  discoverSystemIdentityForPhone,
  resolveSharedPhoneWinners,
  auditGoogleContactsSync,
  executeFullGoogleContactsSyncAndRepair,
  syncSingleGuestToGoogleContacts
} from '../artifacts/api-server/demo-server.mjs';

describe('Google Contacts — CRM Source of Truth, Audit, Internals & Resilience', () => {
  const originalFetch = global.fetch;

  it('1. Escopo & Formato [UH]: exibe [UH XXX] apenas para estadia ativa/confirmada, inclui acompanhantes e cadastros manuais sem reserva', () => {
    const mockDb = {
      guests: [
        { id: 1001, fullName: 'Carlos Ativo', phone: '22991000001', companyName: 'Petrobras' },
        { id: 1002, fullName: 'Maria Historica', phone: '22991000002', companyName: 'Vale', favoriteFlat: '305' },
        { id: 1003, fullName: 'Pedro Manual CRM', phone: '22991000003', createdManually: true },
        { id: 1004, fullName: 'Ana Acompanhante', phone: '22991000004' }
      ],
      reservations: [
        {
          id: 9001,
          code: 'RES-204-9001',
          flatNumber: '204',
          status: 'hospedado',
          guestId: 1001,
          guestName: 'Carlos Ativo',
          guestPhone: '22991000001',
          guests: [
            { index: 1, guestId: 1001, name: 'Carlos Ativo', phone: '22991000001' },
            { index: 2, guestId: 1004, name: 'Ana Acompanhante', phone: '22991000004' }
          ]
        },
        {
          id: 9002,
          code: 'RES-305-9002',
          flatNumber: '305',
          status: 'completed',
          checkoutDone: true,
          guestId: 1002,
          guestName: 'Maria Historica',
          guestPhone: '22991000002'
        }
      ]
    };

    const carlos = buildGuestCallerIdContactData(mockDb, mockDb.guests[0]);
    const maria = buildGuestCallerIdContactData(mockDb, mockDb.guests[1]);
    const pedro = buildGuestCallerIdContactData(mockDb, mockDb.guests[2]);
    const ana = buildGuestCallerIdContactData(mockDb, mockDb.guests[3]);

    assert.strictEqual(carlos.displayName, 'Carlos Ativo • Petrobras [UH 204]');
    assert.strictEqual(maria.displayName, 'Maria Historica • Vale', 'Hóspede com check-out concluído não deve exibir [UH] antiga no nome');
    assert.strictEqual(pedro.displayName, 'Pedro Manual CRM • CorpFlats');
    assert.strictEqual(pedro.e164Phone, '+5522991000003');
    assert.strictEqual(ana.displayName, 'Ana Acompanhante • CorpFlats [UH 204]', 'Acompanhante 2º hóspede em estadia ativa deve receber [UH 204]');
    assert.ok(!ana.phoneVariants.some(v => v.includes('991000001')), 'Acompanhante não pode herdar telefone do titular');
  });

  it('2. Conflito de telefone compartilhado no CRM: elege hóspede prioritário sem descartar ambos e reporta conflito', () => {
    const mockDb = {
      guests: [
        { id: 2001, fullName: 'Roberto Titular Ativo', phone: '21988881111', document: '11122233344', email: 'roberto@test.com' },
        { id: 2002, fullName: 'Juliana Sem Estadia Ativa', phone: '21988881111' }
      ],
      reservations: [
        {
          id: 9101,
          code: 'RES-701-9101',
          flatNumber: '701',
          status: 'hospedado',
          guestId: 2001,
          guestName: 'Roberto Titular Ativo',
          guestPhone: '21988881111'
        }
      ]
    };

    const b1 = { guest: mockDb.guests[0], contactData: buildGuestCallerIdContactData(mockDb, mockDb.guests[0]) };
    const b2 = { guest: mockDb.guests[1], contactData: buildGuestCallerIdContactData(mockDb, mockDb.guests[1]) };

    // Nenhum dos dois perdeu o próprio g.phone por aniquilação mútua
    assert.strictEqual(b1.contactData.e164Phone, '+5521988881111');
    assert.strictEqual(b2.contactData.e164Phone, '+5521988881111');

    const { winners, sharedPhoneConflicts } = resolveSharedPhoneWinners([b2, b1]);
    assert.strictEqual(winners.length, 1);
    assert.strictEqual(winners[0].guest.id, 2001, 'Hóspede hospedado deve vencer o desempate');
    assert.strictEqual(sharedPhoneConflicts.length, 1);
    assert.strictEqual(sharedPhoneConflicts[0].winner.name, 'Roberto Titular Ativo');
    assert.strictEqual(sharedPhoneConflicts[0].others[0].name, 'Juliana Sem Estadia Ativa');
  });

  it('3. Auditoria Dry-Run (zero mutações) + Reparo completo: corrige nome trocado sem tag CorpFlats, restaura Recepção/Garagem de "Ordem de Serviços", descobre OS via destinatários e protege OS desconhecida sem apagar', async () => {
    const mockDb = {
      googleContactsConfig: {
        enabled: true,
        accessToken: 'valid-token',
        tokenExpiresAt: Date.now() + 3600000,
        syncLogs: []
      },
      guests: [
        { id: 3001, fullName: 'Fernanda Costa', phone: '22992223333' }, // Cadastro manual sem reserva!
        { id: 3002, fullName: 'Bruno Almeida', phone: '22993334444' }
      ],
      reservations: [
        {
          id: 9202,
          code: 'RES-410-9202',
          flatNumber: '410',
          status: 'hospedado',
          guestId: 3002,
          guestName: 'Bruno Almeida',
          guestPhone: '22993334444'
        }
      ],
      serviceOrders: [
        {
          id: 'so_1',
          title: 'Manutenção Ar',
          notificationRecipients: [
            { id: 'garage_extra', name: 'Garagem PFB Estacionamento', phone: '22994445555', role: 'garage', enabled: true }
          ]
        }
      ],
      users: [],
      hrEmployees: [],
      invoices: [],
      guestAccounts: []
    };

    const googleConnections = [
      // 1. Contato salvo manualmente (sem tag CorpFlats) com nome de OUTRO hóspede para o telefone de Fernanda Costa
      {
        resourceName: 'people/c_wrong_name_fernanda',
        etag: 'etag-1',
        names: [{ displayName: 'Outro Hospede Errado' }],
        phoneNumbers: [{ value: '+5522992223333' }]
      },
      // 2. Contato duplicado de Fernanda Costa
      {
        resourceName: 'people/c_dup_fernanda',
        etag: 'etag-2',
        names: [{ displayName: 'Duplicata Antiga' }],
        phoneNumbers: [{ value: '(22) 99222-3333' }]
      },
      // 3. Recepção salva como "Ordem de Serviço"
      {
        resourceName: 'people/c_recepcao_os',
        etag: 'etag-3',
        names: [{ displayName: 'Ordem de Serviço (Troca TV)' }],
        phoneNumbers: [{ value: '+552237040100' }]
      },
      // 4. Garagem padrão salva como "Ordem de Serviços" (plural!)
      {
        resourceName: 'people/c_garagem_os',
        etag: 'etag-4',
        names: [{ displayName: 'Ordem de Serviços' }],
        phoneNumbers: [{ value: '+5522997873654' }]
      },
      // 5. Segundo número de Garagem salvo como "Ordem de Serviços" — deve ser auto-descoberto via serviceOrders!
      {
        resourceName: 'people/c_garagem_pfb_os',
        etag: 'etag-5',
        names: [{ displayName: 'Ordem de Serviços (Portão)' }],
        phoneNumbers: [{ value: '+5522994445555' }]
      },
      // 6. Número desconhecido salvo como "Ordem de Serviço" — NUNCA apagar no escuro!
      {
        resourceName: 'people/c_os_desconhecida',
        etag: 'etag-6',
        names: [{ displayName: 'Ordem de Serviço Misteriosa' }],
        phoneNumbers: [{ value: '+5522995556666' }]
      },
      // 7. Contato pessoal fora do CRM — NUNCA tocar!
      {
        resourceName: 'people/c_pessoal_intocado',
        etag: 'etag-7',
        names: [{ displayName: 'Mãe Celular' }],
        phoneNumbers: [{ value: '+5522996667777' }]
      }
    ];

    const writeCalls = [];
    const batchUpdates = [];
    const batchCreates = [];
    const batchDeletes = [];

    global.fetch = async (url, opts = {}) => {
      const u = String(url);
      const method = opts.method || 'GET';
      if (method !== 'GET') writeCalls.push({ url: u, method, body: opts.body });

      if (u.includes('people/me/connections')) {
        return { ok: true, status: 200, json: async () => ({ connections: googleConnections }) };
      }
      if (u.includes('people:batchUpdateContacts')) {
        const body = JSON.parse(opts.body);
        batchUpdates.push(body);
        const updateResult = {};
        for (const rn of Object.keys(body.contacts || {})) {
          updateResult[rn] = { httpStatusCode: 200, person: { resourceName: rn, etag: 'etag-ok' } };
        }
        return { ok: true, status: 200, json: async () => ({ updateResult }) };
      }
      if (u.includes('people:batchCreateContacts')) {
        const body = JSON.parse(opts.body);
        batchCreates.push(body);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            createdPeople: (body.contacts || []).map((_, idx) => ({
              person: { resourceName: `people/c_created_${idx}`, etag: 'etag-new' }
            }))
          })
        };
      }
      if (u.includes('people:batchDeleteContacts')) {
        const body = JSON.parse(opts.body);
        batchDeletes.push(...(body.resourceNames || []));
        return { ok: true, status: 200, json: async () => ({}) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };

    try {
      // A) Auditoria Dry-Run NÃO pode fazer nenhuma requisição de escrita!
      const audit = await auditGoogleContactsSync(mockDb);
      assert.strictEqual(audit.success, true);
      assert.strictEqual(writeCalls.length, 0, 'Auditoria dry-run não pode fazer nenhuma mutação na Google API');
      assert.strictEqual(audit.wrongNameFixes.length, 1);
      assert.strictEqual(audit.wrongNameFixes[0].currentName, 'Outro Hospede Errado');
      assert.strictEqual(audit.wrongNameFixes[0].expectedName, 'Fernanda Costa • CorpFlats');
      assert.strictEqual(audit.missingGuests.length, 1);
      assert.strictEqual(audit.missingGuests[0].displayName, 'Bruno Almeida • CorpFlats [UH 410]');
      assert.strictEqual(audit.unknownServiceOrderContacts.length, 1);
      assert.strictEqual(audit.unknownServiceOrderContacts[0].resourceName, 'people/c_os_desconhecida');
      assert.ok(audit.internalFixes.some(f => f.resourceName === 'people/c_recepcao_os' && f.expectedName === 'Recepção Soho'));
      assert.ok(audit.internalFixes.some(f => f.resourceName === 'people/c_garagem_os' && f.expectedName === 'Portaria / Garagem Soho'));
      assert.ok(audit.internalFixes.some(f => f.resourceName === 'people/c_garagem_pfb_os' && f.expectedName === 'Garagem PFB Estacionamento' && f.autoDiscovered === true));

      // B) Execução real do reparo
      const syncResult = await executeFullGoogleContactsSyncAndRepair(mockDb, { bypassLock: true });
      assert.strictEqual(syncResult.success, true);

      const allUpdatedContacts = Object.assign({}, ...batchUpdates.map(b => b.contacts));
      assert.strictEqual(allUpdatedContacts['people/c_wrong_name_fernanda']?.names?.[0]?.givenName, 'Fernanda Costa • CorpFlats');
      assert.strictEqual(allUpdatedContacts['people/c_recepcao_os']?.names?.[0]?.givenName, 'Recepção Soho');
      assert.strictEqual(allUpdatedContacts['people/c_garagem_os']?.names?.[0]?.givenName, 'Portaria / Garagem Soho');
      assert.strictEqual(allUpdatedContacts['people/c_garagem_pfb_os']?.names?.[0]?.givenName, 'Garagem PFB Estacionamento');

      // Duplicata de Fernanda removida; OS desconhecida e contato pessoal NUNCA removidos nem alterados!
      assert.ok(batchDeletes.includes('people/c_dup_fernanda'), 'Duplicata de Fernanda deve ser excluída');
      assert.ok(!batchDeletes.includes('people/c_os_desconhecida'), 'OS desconhecida NÃO pode ser apagada no escuro');
      assert.ok(!batchDeletes.includes('people/c_pessoal_intocado'), 'Contato pessoal fora do CRM NÃO pode ser apagado');
      assert.strictEqual(allUpdatedContacts['people/c_pessoal_intocado'], undefined, 'Contato pessoal fora do CRM NÃO pode ser alterado');

      // Bruno Almeida foi criado
      const createdNames = batchCreates.flatMap(b => b.contacts.map(c => c.contactPerson.names[0].givenName));
      assert.ok(createdNames.includes('Bruno Almeida • CorpFlats [UH 410]'));
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('4. Resiliência: fallback individual quando batchCreateContacts falha e auto-refresh OAuth2 em 401', async () => {
    const mockDb = {
      googleContactsConfig: {
        enabled: true,
        clientId: 'cid',
        clientSecret: 'csec',
        accessToken: 'expired-token',
        refreshToken: 'valid-refresh',
        tokenExpiresAt: Date.now() + 600000,
        syncLogs: []
      },
      guests: [
        { id: 4001, fullName: 'Hóspede Um', phone: '22991110011', birthDate: '9999-99-99' }, // Data inválida sanitizada no payload!
        { id: 4002, fullName: 'Hóspede Dois', phone: '22991110022' }
      ],
      reservations: [],
      invoices: [],
      guestAccounts: []
    };

    // Verifica que data de nascimento impossível não vai para o payload (evita erro 400 em lote)
    const c1 = buildGuestCallerIdContactData(mockDb, mockDb.guests[0]);
    const p1 = buildGooglePersonPayload(c1, 4001);
    assert.strictEqual(p1.birthdays, undefined, 'Data de nascimento inválida deve ser omitida do payload');

    let refreshedCalled = false;
    let individualCreateCalls = 0;

    global.fetch = async (url, opts = {}) => {
      const u = String(url);
      const auth = opts.headers?.Authorization || '';

      if (u.includes('oauth2.googleapis.com/token')) {
        refreshedCalled = true;
        return { ok: true, status: 200, json: async () => ({ access_token: 'fresh-token', expires_in: 3600 }) };
      }
      if (auth === 'Bearer expired-token') {
        return { ok: false, status: 401, text: async () => 'Unauthorized' };
      }
      if (u.includes('people/me/connections')) {
        return { ok: true, status: 200, json: async () => ({ connections: [] }) };
      }
      if (u.includes('people:batchCreateContacts')) {
        // Simula falha de lote 400 -> deve acionar fallback individual!
        return { ok: false, status: 400, text: async () => 'Batch validation error' };
      }
      if (u.includes('people:createContact')) {
        individualCreateCalls++;
        return {
          ok: true,
          status: 200,
          json: async () => ({ resourceName: `people/c_fb_${individualCreateCalls}`, etag: 'etag-fb' })
        };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };

    try {
      // Desabilita criação de internos padrão neste mock focado em hóspedes
      for (const spec of getProtectedInternalContacts(mockDb)) {
        spec.syncToGoogle = false;
      }
      mockDb.googleContactsConfig.protectedInternalContacts.forEach(s => { s.syncToGoogle = false; });

      const res = await executeFullGoogleContactsSyncAndRepair(mockDb, { bypassLock: true });
      assert.strictEqual(refreshedCalled, true, 'Deve renovar o token OAuth2 automaticamente em 401');
      assert.strictEqual(res.success, true);
      assert.strictEqual(individualCreateCalls, 2, 'Quando o lote falha, deve cair para criação individual dos 2 hóspedes');
      assert.strictEqual(res.createdCount, 2);
      assert.strictEqual(mockDb.guests[0].googleContactResourceName, 'people/c_fb_1');
      assert.strictEqual(mockDb.guests[1].googleContactResourceName, 'people/c_fb_2');
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('5. Sync individual (CRM fonte da verdade por telefone): renomeia contato errado exclusivo in-place e limpa duplicata', async () => {
    const calls = [];
    global.fetch = async (url, opts = {}) => {
      const u = String(url);
      const method = opts.method || 'GET';
      calls.push({ url: u, method, body: opts.body });

      if (u.includes('people:searchContacts')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            results: [
              {
                person: {
                  resourceName: 'people/c_wrong_exclusive',
                  etag: 'etag-w',
                  names: [{ displayName: 'Nome Errado Outro Hospede' }],
                  phoneNumbers: [{ value: '+5521976403551' }]
                }
              },
              {
                person: {
                  resourceName: 'people/c_extra_dup',
                  etag: 'etag-d',
                  names: [{ displayName: 'Copia Duplicada' }],
                  phoneNumbers: [{ value: '(21) 97640-3551' }]
                }
              }
            ]
          })
        };
      }
      if (u.includes('people/c_wrong_exclusive?personFields')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            resourceName: 'people/c_wrong_exclusive',
            etag: 'etag-w',
            names: [{ displayName: 'Nome Errado Outro Hospede' }],
            phoneNumbers: [{ value: '+5521976403551' }]
          })
        };
      }
      if (u.includes('people/c_wrong_exclusive:updateContact')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ resourceName: 'people/c_wrong_exclusive', etag: 'etag-w-new' })
        };
      }
      if (u.includes('people/c_extra_dup:deleteContact')) {
        return { ok: true, status: 200, json: async () => ({}) };
      }
      return { ok: false, status: 404, text: async () => 'Not found' };
    };

    try {
      const mockDb = {
        googleContactsConfig: { enabled: true, accessToken: 'valid-token', syncLogs: [] },
        guests: [{ id: 5001, fullName: 'Roselene da Silva', phone: '21976403551' }],
        reservations: []
      };
      const result = await syncSingleGuestToGoogleContacts(mockDb, mockDb.guests[0], { skipSave: true });
      assert.strictEqual(result.success, true);
      assert.strictEqual(result.action, 'updated', 'Deve renomear in-place em vez de criar contato duplicado');
      assert.strictEqual(mockDb.guests[0].googleContactResourceName, 'people/c_wrong_exclusive');
      assert.ok(calls.some(c => c.url.includes('people/c_extra_dup:deleteContact') && c.method === 'DELETE'), 'Deve remover duplicata exclusiva');
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('6. Limpeza de processo', () => {
    setTimeout(() => { process.exit(0); }, 50);
  });
});
