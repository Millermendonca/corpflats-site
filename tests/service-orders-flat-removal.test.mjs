import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

describe('Service Orders — Remoção e Re-adição de Flats (HTTP + Persistência + Merge/Audit)', () => {
  const PORT = 3994;
  const BASE_URL = `http://127.0.0.1:${PORT}`;
  const prodDbPath = path.resolve('data/database.json');
  const isolatedDbPath = path.resolve('data/isolated-flat-removal-test.json');
  let serverProcess = null;
  let adminCookie = '';

  function adminHeaders() {
    return {
      'Content-Type': 'application/json',
      'Cookie': adminCookie
    };
  }

  async function loginAsTestAdmin() {
    const res = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'test_admin_flat_removal',
        password: 'test_password_123'
      })
    });
    assert.strictEqual(res.status, 200, 'Login do admin de teste deve retornar 200');
    const setCookie = res.headers.get('set-cookie') || '';
    const match = setCookie.match(/([^;\s]+=[^;\s]+)/);
    assert.ok(match, 'Login deve emitir cookie de sessão assinado');
    adminCookie = match[1];
  }

  async function startIsolatedServer() {
    const proc = spawn('node', ['artifacts/api-server/demo-server.mjs'], {
      env: {
        ...process.env,
        PORT: String(PORT),
        NODE_ENV: 'test',
        DATABASE_URL: '',
        DATABASE_FILE: isolatedDbPath
      },
      stdio: 'pipe'
    });
    proc.stderr.on('data', () => {});
    for (let i = 0; i < 60; i++) {
      try {
        const res = await fetch(`${BASE_URL}/api/flats`);
        if (res.ok) return proc;
      } catch (_) {}
      await new Promise(r => setTimeout(r, 250));
    }
    proc.kill('SIGTERM');
    throw new Error('Servidor isolado não respondeu a tempo');
  }

  async function stopIsolatedServer(proc) {
    if (!proc) return;
    await new Promise((resolve) => {
      proc.once('exit', () => resolve());
      proc.kill('SIGTERM');
      setTimeout(() => {
        try { proc.kill('SIGKILL'); } catch (_) {}
        resolve();
      }, 2500);
    });
  }

  before(async () => {
    fs.copyFileSync(prodDbPath, isolatedDbPath);
    const isoData = JSON.parse(fs.readFileSync(isolatedDbPath, 'utf8'));
    if (isoData.zapiConfig) {
      isoData.zapiConfig = { ...isoData.zapiConfig, token: '', clientToken: '' };
    }
    if (!Array.isArray(isoData.users)) isoData.users = [];
    isoData.users = isoData.users.filter(u => u.username !== 'test_admin_flat_removal');
    isoData.users.push({
      id: 99991,
      username: 'test_admin_flat_removal',
      name: 'Admin Teste Remoção',
      role: 'admin',
      active: true,
      passwordHash: 'test_password_123'
    });
    fs.writeFileSync(isolatedDbPath, JSON.stringify(isoData));
    serverProcess = await startIsolatedServer();
    await loginAsTestAdmin();
  });

  after(async () => {
    await stopIsolatedServer(serverProcess);
    try { fs.unlinkSync(isolatedDbPath); } catch (_) {}
  });

  let createdOrderId = null;
  let createdOrderToken = null;
  let snapshotBeforeRemoval = null;
  let snapshotAfterRemoval = null;

  it('1. Cria campanha de pintura com 4 flats (113, 116, 211, 313) e conclui o 113', async () => {
    const createRes = await fetch(`${BASE_URL}/api/service-orders`, {
      method: 'POST',
      headers: adminHeaders(),
      body: JSON.stringify({
        title: 'Campanha de Pintura Teste Remoção',
        serviceTypeId: 'pintura',
        maxSimultaneousFlats: 2,
        maxFlatsPerDay: 4,
        requirePhotos: false,
        defaultInstructions: 'Pintura completa',
        notificationRecipients: [],
        blockFlats: true,
        blockStartDate: '2026-12-20',
        blockEndDate: '2026-12-22',
        flats: [
          { flatId: 1, flatNumber: '113', instructions: 'Pintar sala' },
          { flatId: 3, flatNumber: '116', instructions: 'Pintura completa' },
          { flatId: 4, flatNumber: '211', instructions: 'Pintura completa' },
          { flatId: 7, flatNumber: '313', instructions: 'Pintura completa' }
        ]
      })
    });
    assert.strictEqual(createRes.status, 201);
    const created = await createRes.json();
    createdOrderId = created.id;
    createdOrderToken = created.token;
    assert.strictEqual(created.flats.length, 4);
    snapshotBeforeRemoval = structuredClone(created);

    const completeRes = await fetch(`${BASE_URL}/api/service-orders/${createdOrderId}/flats/1/admin-complete`, {
      method: 'POST',
      headers: adminHeaders(),
      body: JSON.stringify({ observations: 'Já pintado anteriormente' })
    });
    assert.strictEqual(completeRes.status, 200);
  });

  it('2. PATCH removendo 116 e 313 efetiva a remoção em todos os endpoints e limpa roomBlocks', async () => {
    const patchRes = await fetch(`${BASE_URL}/api/service-orders/${createdOrderId}`, {
      method: 'PATCH',
      headers: adminHeaders(),
      body: JSON.stringify({
        title: 'Campanha de Pintura Teste Remoção',
        flats: [
          { flatId: 1, flatNumber: '113', instructions: 'Pintar sala atualizada' },
          { flatId: 4, flatNumber: '211', instructions: 'Pintura completa' }
        ]
      })
    });
    assert.strictEqual(patchRes.status, 200);
    const updated = await patchRes.json();
    snapshotAfterRemoval = structuredClone(updated);

    assert.deepStrictEqual(
      updated.flats.map(f => String(f.flatNumber)).sort(),
      ['113', '211']
    );
    const flat113 = updated.flats.find(f => Number(f.flatId) === 1);
    assert.strictEqual(flat113.status, 'done', 'Status done do flat mantido deve ser preservado');
    assert.strictEqual(flat113.instructions, 'Pintar sala atualizada');
    assert.ok(updated.removedFlats?.['3'], 'Tombstone do flat 116 (id 3) deve ser gravado');
    assert.ok(updated.removedFlats?.['7'], 'Tombstone do flat 313 (id 7) deve ser gravado');
    assert.ok(updated.flatsUpdatedAt, 'flatsUpdatedAt deve ser gravado');

    // Confirma em GET /api/service-orders (lista)
    const listRes = await fetch(`${BASE_URL}/api/service-orders`, { headers: adminHeaders() });
    assert.strictEqual(listRes.status, 200);
    const list = await listRes.json();
    const inList = list.find(o => o.id === createdOrderId);
    assert.deepStrictEqual(inList.flats.map(f => String(f.flatNumber)).sort(), ['113', '211']);

    // Confirma em GET /api/service-orders/:id/progress
    const progRes = await fetch(`${BASE_URL}/api/service-orders/${createdOrderId}/progress`, { headers: adminHeaders() });
    assert.strictEqual(progRes.status, 200);
    const prog = await progRes.json();
    assert.strictEqual(prog.stats.total, 2);
    assert.deepStrictEqual(prog.flats.map(f => String(f.flatNumber)).sort(), ['113', '211']);

    // Confirma em GET /api/service/public/:token (portal do prestador)
    const pubRes = await fetch(`${BASE_URL}/api/service/public/${createdOrderToken}`);
    assert.strictEqual(pubRes.status, 200);
    const pub = await pubRes.json();
    assert.deepStrictEqual(pub.order.flats.map(f => String(f.flatNumber)).sort(), ['113', '211']);

    // Confirma que roomBlocks de 116 e 313 foram removidos no disco
    const persisted = JSON.parse(fs.readFileSync(isolatedDbPath, 'utf8'));
    const blocksForOrder = (persisted.roomBlocks || []).filter(b => b.serviceOrderId === createdOrderId);
    assert.deepStrictEqual(blocksForOrder.map(b => String(b.flatNumber)), ['211']);
  });

  it('3. PATCH com flats vazio retorna 400 e PATCH sem campo flats preserva lista atual', async () => {
    const emptyRes = await fetch(`${BASE_URL}/api/service-orders/${createdOrderId}`, {
      method: 'PATCH',
      headers: adminHeaders(),
      body: JSON.stringify({ flats: [] })
    });
    assert.strictEqual(emptyRes.status, 400);

    const titleOnlyRes = await fetch(`${BASE_URL}/api/service-orders/${createdOrderId}`, {
      method: 'PATCH',
      headers: adminHeaders(),
      body: JSON.stringify({ title: 'Campanha de Pintura (Título Editado)' })
    });
    assert.strictEqual(titleOnlyRes.status, 200);
    const titleOnly = await titleOnlyRes.json();
    assert.deepStrictEqual(titleOnly.flats.map(f => String(f.flatNumber)).sort(), ['113', '211']);
  });

  it('4. Após reiniciar o servidor, 116 e 313 continuam removidos', async () => {
    await stopIsolatedServer(serverProcess);
    serverProcess = await startIsolatedServer();
    await loginAsTestAdmin();

    const getRes = await fetch(`${BASE_URL}/api/service-orders/${createdOrderId}`, { headers: adminHeaders() });
    assert.strictEqual(getRes.status, 200);
    const reloaded = await getRes.json();
    assert.deepStrictEqual(reloaded.flats.map(f => String(f.flatNumber)).sort(), ['113', '211']);
  });

  it('5. Permite re-adicionar um flat anteriormente removido (116) sem perder dados', async () => {
    await new Promise(r => setTimeout(r, 20));
    const readdRes = await fetch(`${BASE_URL}/api/service-orders/${createdOrderId}`, {
      method: 'PATCH',
      headers: adminHeaders(),
      body: JSON.stringify({
        flats: [
          { flatId: 1, flatNumber: '113', instructions: 'Pintar sala atualizada' },
          { flatId: 3, flatNumber: '116', instructions: 'Re-adicionado para retoque' },
          { flatId: 4, flatNumber: '211', instructions: 'Pintura completa' }
        ]
      })
    });
    assert.strictEqual(readdRes.status, 200);
    const readded = await readdRes.json();
    assert.deepStrictEqual(readded.flats.map(f => String(f.flatNumber)).sort(), ['113', '116', '211']);
    assert.strictEqual(readded.removedFlats?.['3'], undefined, 'Tombstone do 116 deve ser limpo ao re-adicionar');
    assert.ok(readded.removedFlats?.['7'], 'Tombstone do 313 deve permanecer');
    const flat116 = readded.flats.find(f => Number(f.flatId) === 3);
    assert.ok(flat116.addedAt, 'Flat re-adicionado deve ter addedAt');
    assert.strictEqual(flat116.status, 'pending');
  });

  it('6. reconcileUniversalIntegrity não ressuscita flats removidos e respeita re-adições + reconcileFromAuditLogs', async () => {
    await stopIsolatedServer(serverProcess);
    serverProcess = null;

    const script = `
      const mod = await import('./artifacts/api-server/demo-server.mjs');
      const { db, reconcileUniversalIntegrity, reconcileFromAuditLogs } = mod;

      const orderId = ${JSON.stringify(createdOrderId)};
      const oldSnap = ${JSON.stringify(snapshotBeforeRemoval)};
      const midSnap = ${JSON.stringify(snapshotAfterRemoval)};

      // Caso A: Estado atual tem [113, 116 (re-adicionado), 211] e 313 removido.
      // Fazendo merge com snapshot antigo (que tinha 113, 116, 211, 313): 313 NÃO pode ressuscitar!
      reconcileUniversalIntegrity({ serviceOrders: [oldSnap] }, true);
      let ord = db.serviceOrders.find(o => o.id === orderId);
      const numsAfterOldMerge = ord.flats.map(f => String(f.flatNumber)).sort();
      if (JSON.stringify(numsAfterOldMerge) !== JSON.stringify(['113', '116', '211'])) {
        throw new Error('Merge com snapshot antigo falhou: ' + JSON.stringify(numsAfterOldMerge));
      }

      // Caso B: Fazendo merge com snapshot intermediário (onde 116 estava removido em T2, antes da re-adição em T3):
      // 116 DEVE permanecer porque foi re-adicionado depois de T2!
      reconcileUniversalIntegrity({ serviceOrders: [midSnap] }, true);
      ord = db.serviceOrders.find(o => o.id === orderId);
      const numsAfterMidMerge = ord.flats.map(f => String(f.flatNumber)).sort();
      if (JSON.stringify(numsAfterMidMerge) !== JSON.stringify(['113', '116', '211'])) {
        throw new Error('Merge com snapshot intermediário falhou: ' + JSON.stringify(numsAfterMidMerge));
      }

      // Caso C: Estado em memória é antigo (4 flats) e incomingState é midSnap (sem 116 e 313):
      // 116 e 313 devem ser removidos do estado em memória!
      const idx = db.serviceOrders.findIndex(o => o.id === orderId);
      db.serviceOrders[idx] = structuredClone(oldSnap);
      reconcileUniversalIntegrity({ serviceOrders: [midSnap] }, true);
      ord = db.serviceOrders.find(o => o.id === orderId);
      const numsAfterNewerIncoming = ord.flats.map(f => String(f.flatNumber)).sort();
      if (JSON.stringify(numsAfterNewerIncoming) !== JSON.stringify(['113', '211'])) {
        throw new Error('Merge com incoming mais novo falhou: ' + JSON.stringify(numsAfterNewerIncoming));
      }

      // Caso D: Reconciliação via Audit Log com evento updated mais novo remove flats ausentes
      db.serviceOrders[idx] = structuredClone(oldSnap);
      const fakePgPool = {
        async query() {
          return {
            rows: [
              {
                action: 'SERVICE_ORDER_UPDATED',
                timestamp: midSnap.updatedAt,
                details: {
                  serviceOrderId: orderId,
                  action: 'updated',
                  order: midSnap
                }
              }
            ]
          };
        }
      };
      await reconcileFromAuditLogs(db, fakePgPool);
      ord = db.serviceOrders.find(o => o.id === orderId);
      const numsAfterAudit = ord.flats.map(f => String(f.flatNumber)).sort();
      if (JSON.stringify(numsAfterAudit) !== JSON.stringify(['113', '211'])) {
        throw new Error('Reconciliação audit log falhou: ' + JSON.stringify(numsAfterAudit));
      }

      console.log('MERGE_AND_AUDIT_OK');
      process.exit(0);
    `;

    const { status, stdout, stderr } = await new Promise((resolve) => {
      const child = spawn('node', ['--input-type=module', '-e', script], {
        env: { ...process.env, DATABASE_URL: '', DATABASE_FILE: isolatedDbPath, PORT: '3995', NODE_ENV: 'test' },
        stdio: 'pipe'
      });
      let out = '';
      let err = '';
      child.stdout.on('data', d => { out += d.toString(); });
      child.stderr.on('data', d => { err += d.toString(); });
      child.on('exit', code => resolve({ status: code, stdout: out, stderr: err }));
    });

    assert.strictEqual(status, 0, `Falha no teste de merge/audit: ${stderr}\n${stdout}`);
    assert.ok(stdout.includes('MERGE_AND_AUDIT_OK'), `Saída inesperada: ${stdout}`);
  });
});
