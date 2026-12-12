import { useEffect } from "react";
import { Link } from "wouter";
import {
  ArrowLeft,
  Building2,
  CheckCircle2,
  FileText,
  Lock,
  Mail,
  MapPin,
  MessageCircle,
  Printer,
  Scale,
  ShieldCheck,
} from "lucide-react";
import { CorpFlatsIcon, CorpFlatsWordmark } from "@/components/brand-logo";

const LAST_UPDATED_LABEL = "11 de dezembro de 2026";
const LAST_UPDATED_ISO = "2026-12-11";

const OFFICIAL_COMPANY = {
  brandName: "CorpFlats",
  legalName: "CORP FLATS HOSPEDAGEM LTDA",
  cnpj: "47.964.813/0001-65",
  cadastur: "19.034.812/0001-90",
  building: "Edifício Soho Residence Service",
  address: "Rua Conselheiro Otaviano, 209 — Centro, Campos dos Goytacazes/RJ, CEP 28010-140",
  email: "reservas@corpflats.com.br",
  whatsappDisplay: "(22) 99712-4021",
  whatsappHref: "https://wa.me/5522997124021",
  website: "https://corpflats.com.br",
};

interface LegalSectionItem {
  id: string;
  label: string;
}

interface LegalLayoutProps {
  activePage: "privacy" | "terms";
  pageTitle: string;
  badgeText: string;
  heading: string;
  lead: string;
  sections: LegalSectionItem[];
  children: React.ReactNode;
}

function LegalDocumentLayout({
  activePage,
  pageTitle,
  badgeText,
  heading,
  lead,
  sections,
  children,
}: LegalLayoutProps) {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = pageTitle;
    window.scrollTo({ top: 0, behavior: "auto" });
    return () => {
      document.title = previousTitle;
    };
  }, [pageTitle]);

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#1E293B] font-['Inter',sans-serif] antialiased selection:bg-[#C5A059]/25 selection:text-[#091E26] print:bg-white">
      <a
        href="#conteudo-principal"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:inline-flex focus:items-center focus:min-h-[44px] focus:px-4 focus:py-2 focus:rounded-xl focus:bg-[#091E26] focus:text-[#E5C98B] focus:border focus:border-[#C5A059] focus:font-semibold focus:shadow-lg"
      >
        Pular para o conteúdo principal
      </a>

      {/* Cabeçalho Institucional Dark Executive */}
      <header className="bg-gradient-to-br from-[#091E26] via-[#0F3D4C] to-[#091E26] text-[#F8FAFC] border-b border-[#C5A059]/40 print:bg-white print:text-[#091E26] print:border-[#091E26]">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 pt-5 pb-9 sm:pb-12">
          {/* Barra superior */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-6 border-b border-white/10 print:border-slate-200">
            <Link
              href="/"
              className="inline-flex items-center gap-2.5 min-h-[44px] rounded-xl pr-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C5A059]"
            >
              <CorpFlatsIcon className="w-9 h-9 shrink-0" />
              <div className="flex flex-col leading-tight">
                <span translate="no">
                  <CorpFlatsWordmark className="text-base sm:text-lg text-white print:text-[#091E26]" />
                </span>
                <span className="text-[11px] font-medium text-[#CBD5E1] print:text-slate-600">
                  {OFFICIAL_COMPANY.building}
                </span>
              </div>
            </Link>

            <nav aria-label="Principal" className="flex flex-wrap items-center gap-2 print:hidden">
              <Link
                href="/"
                className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 rounded-xl text-xs sm:text-sm font-semibold text-[#F8FAFC] bg-white/10 hover:bg-white/15 border border-white/15 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C5A059]"
              >
                <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Voltar ao site</span>
              </Link>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 rounded-xl text-xs sm:text-sm font-semibold text-[#E5C98B] bg-[#091E26]/70 hover:bg-[#091E26] border border-[#C5A059]/45 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C5A059]"
              >
                <Printer className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Imprimir</span>
              </button>
            </nav>
          </div>

          {/* Título e metadados do documento */}
          <div className="pt-7 sm:pt-9 max-w-3xl">
            <p className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#C5A059]/15 text-[#E5C98B] border border-[#C5A059]/35 font-['Plus_Jakarta_Sans',sans-serif] text-[11px] font-bold uppercase tracking-[0.16em] mb-4 print:bg-transparent print:text-[#0F3D4C] print:border-[#0F3D4C]">
              {activePage === "privacy" ? (
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <Scale className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>{badgeText}</span>
            </p>

            <h1
              id="conteudo-principal"
              tabIndex={-1}
              className="font-['Plus_Jakarta_Sans',sans-serif] text-2xl sm:text-4xl font-extrabold tracking-tight text-white leading-tight focus:outline-none print:text-[#091E26]"
            >
              {heading}
            </h1>

            <p className="mt-3.5 text-sm sm:text-base text-[#CBD5E1] leading-relaxed print:text-slate-700">
              {lead}
            </p>

            <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#CBD5E1] print:text-slate-600">
              <span>
                Última atualização:{" "}
                <time dateTime={LAST_UPDATED_ISO} className="font-semibold text-white print:text-[#091E26]">
                  {LAST_UPDATED_LABEL}
                </time>
              </span>
              <span aria-hidden="true" className="text-[#C5A059]">
                •
              </span>
              <span translate="no">
                {OFFICIAL_COMPANY.legalName} — CNPJ {OFFICIAL_COMPANY.cnpj}
              </span>
            </div>

            {/* Alternador entre documentos institucionais */}
            <nav
              aria-label="Documentos legais"
              className="mt-6 inline-flex flex-wrap gap-2 print:hidden"
            >
              <Link
                href="/privacidade"
                aria-current={activePage === "privacy" ? "page" : undefined}
                className={`inline-flex items-center gap-2 min-h-[44px] px-4 rounded-xl text-xs sm:text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C5A059] ${
                  activePage === "privacy"
                    ? "bg-[#C5A059] text-[#091E26] shadow-sm"
                    : "bg-white/10 text-[#F8FAFC] hover:bg-white/15 border border-white/15"
                }`}
              >
                <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Política de Privacidade</span>
              </Link>
              <Link
                href="/termos"
                aria-current={activePage === "terms" ? "page" : undefined}
                className={`inline-flex items-center gap-2 min-h-[44px] px-4 rounded-xl text-xs sm:text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C5A059] ${
                  activePage === "terms"
                    ? "bg-[#C5A059] text-[#091E26] shadow-sm"
                    : "bg-white/10 text-[#F8FAFC] hover:bg-white/15 border border-white/15"
                }`}
              >
                <FileText className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Termos de Serviço</span>
              </Link>
            </nav>
          </div>
        </div>
      </header>

      {/* Corpo do Documento com Índice Lateral */}
      <main className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Índice lateral */}
          <aside className="lg:col-span-4 lg:sticky lg:top-6 space-y-5 print:hidden">
            <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-5">
              <p className="font-['Plus_Jakarta_Sans',sans-serif] text-xs font-bold uppercase tracking-[0.14em] text-[#0F3D4C] mb-3">
                Índice do Documento
              </p>
              <nav aria-label="Seções do documento">
                <ol className="space-y-1 text-sm">
                  {sections.map((sec, idx) => (
                    <li key={sec.id}>
                      <a
                        href={`#${sec.id}`}
                        className="flex items-center gap-2.5 min-h-[40px] px-2.5 py-1.5 rounded-lg text-[#475569] hover:text-[#091E26] hover:bg-[#F8FAFC] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F3D4C]"
                      >
                        <span className="font-['Plus_Jakarta_Sans',sans-serif] text-xs font-bold text-[#C5A059] w-5 shrink-0">
                          {String(idx + 1).padStart(2, "0")}
                        </span>
                        <span className="leading-snug">{sec.label}</span>
                      </a>
                    </li>
                  ))}
                </ol>
              </nav>
            </div>

            {/* Cartão do Controlador / Atendimento */}
            <div className="bg-[#091E26] text-[#F8FAFC] rounded-2xl border border-[#C5A059]/40 p-5 space-y-3 shadow-sm">
              <p className="font-['Plus_Jakarta_Sans',sans-serif] text-[11px] font-bold uppercase tracking-[0.16em] text-[#E5C98B]">
                Controlador & Canal Oficial
              </p>
              <p className="font-['Plus_Jakarta_Sans',sans-serif] font-bold text-sm text-white" translate="no">
                {OFFICIAL_COMPANY.legalName}
              </p>
              <ul role="list" className="space-y-2 text-xs text-[#CBD5E1]">
                <li className="flex items-start gap-2">
                  <Building2 className="w-4 h-4 text-[#C5A059] shrink-0 mt-0.5" aria-hidden="true" />
                  <span translate="no">
                    CNPJ {OFFICIAL_COMPANY.cnpj} • Cadastur {OFFICIAL_COMPANY.cadastur}
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <MapPin className="w-4 h-4 text-[#C5A059] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{OFFICIAL_COMPANY.address}</span>
                </li>
              </ul>
              <div className="pt-2 border-t border-white/10 flex flex-col gap-2">
                <a
                  href={`mailto:${OFFICIAL_COMPANY.email}`}
                  className="inline-flex items-center gap-2 min-h-[44px] px-3 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C5A059]"
                >
                  <Mail className="w-4 h-4 text-[#E5C98B] shrink-0" aria-hidden="true" />
                  <span translate="no" className="break-all">
                    {OFFICIAL_COMPANY.email}
                  </span>
                </a>
                <a
                  href={OFFICIAL_COMPANY.whatsappHref}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 min-h-[44px] px-3 rounded-xl bg-[#0F3D4C] hover:bg-[#134D60] border border-[#C5A059]/35 text-xs font-semibold text-white transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C5A059]"
                >
                  <MessageCircle className="w-4 h-4 text-[#34D399] shrink-0" aria-hidden="true" />
                  <span translate="no">WhatsApp 24h {OFFICIAL_COMPANY.whatsappDisplay}</span>
                </a>
              </div>
            </div>
          </aside>

          {/* Conteúdo Jurídico */}
          <article className="lg:col-span-8 bg-white rounded-2xl border border-slate-200/90 shadow-sm p-6 sm:p-9 space-y-8 print:shadow-none print:border-none print:p-0">
            {children}
          </article>
        </div>
      </main>

      {/* Rodapé Institucional */}
      <footer className="bg-white border-t border-slate-200 mt-10 py-8 px-4 sm:px-6 lg:px-8 text-xs text-[#475569] print:border-slate-300">
        <div className="max-w-5xl mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="font-['Plus_Jakarta_Sans',sans-serif] font-bold text-[#091E26]" translate="no">
              {OFFICIAL_COMPANY.brandName} — {OFFICIAL_COMPANY.building}
            </p>
            <p translate="no">
              {OFFICIAL_COMPANY.legalName} • CNPJ {OFFICIAL_COMPANY.cnpj} • Campos dos Goytacazes/RJ
            </p>
          </div>

          <nav aria-label="Links do rodapé" className="flex flex-wrap items-center gap-4 print:hidden">
            <Link
              href="/"
              className="min-h-[44px] inline-flex items-center text-[#0F3D4C] font-semibold hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F3D4C]"
            >
              Site Oficial
            </Link>
            <Link
              href="/privacidade"
              className="min-h-[44px] inline-flex items-center text-[#0F3D4C] font-semibold hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F3D4C]"
            >
              Política de Privacidade
            </Link>
            <Link
              href="/termos"
              className="min-h-[44px] inline-flex items-center text-[#0F3D4C] font-semibold hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F3D4C]"
            >
              Termos de Serviço
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}

const PRIVACY_SECTIONS: LegalSectionItem[] = [
  { id: "controlador", label: "Controlador e Abrangência" },
  { id: "dados-coletados", label: "Dados Pessoais Coletados" },
  { id: "finalidades", label: "Finalidades e Bases Legais (LGPD)" },
  { id: "apis-google", label: "Uso de APIs e Serviços do Google" },
  { id: "compartilhamento", label: "Compartilhamento de Dados" },
  { id: "cookies", label: "Cookies e Métricas de Navegação" },
  { id: "seguranca-retencao", label: "Segurança e Prazo de Retenção" },
  { id: "direitos-titular", label: "Seus Direitos e Canal LGPD" },
];

export function PrivacyPolicyPage() {
  return (
    <LegalDocumentLayout
      activePage="privacy"
      pageTitle="Política de Privacidade | CorpFlats"
      badgeText="Privacidade & LGPD • Lei nº 13.709/2018"
      heading="Política de Privacidade da CorpFlats"
      lead="Transparência sobre como a CorpFlats coleta, utiliza, protege e armazena os dados pessoais de hóspedes, clientes corporativos, visitantes do site e usuários autenticados em corpflats.com.br."
      sections={PRIVACY_SECTIONS}
    >
      <section id="controlador" className="scroll-mt-6 space-y-3">
        <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-xl font-bold text-[#091E26] border-b border-[#C5A059]/30 pb-2">
          1. Identificação do Controlador e Abrangência
        </h2>
        <p className="text-sm sm:text-[15px] leading-relaxed text-[#334155]">
          Esta Política de Privacidade aplica-se ao site oficial{" "}
          <strong className="text-[#091E26]">corpflats.com.br</strong>, aos portais digitais do hóspede
          (pré-check-in, portal da reserva, cardápio de café da manhã, frigobar, check-out expresso e área
          do cliente) e aos canais oficiais de atendimento e operação da{" "}
          <strong className="text-[#091E26]" translate="no">
            {OFFICIAL_COMPANY.legalName}
          </strong>{" "}
          (nome fantasia <strong className="text-[#091E26]" translate="no">CorpFlats</strong>), inscrita no CNPJ nº{" "}
          <span translate="no">{OFFICIAL_COMPANY.cnpj}</span>, Cadastur{" "}
          <span translate="no">{OFFICIAL_COMPANY.cadastur}</span>, sediada na{" "}
          {OFFICIAL_COMPANY.address}.
        </p>
        <p className="text-sm sm:text-[15px] leading-relaxed text-[#334155]">
          Todo tratamento de dados pessoais realizado pela CorpFlats observa integralmente a Lei Geral de
          Proteção de Dados Pessoais (LGPD — Lei nº 13.709/2018), o Marco Civil da Internet e as normas
          regulatórias do setor de hospedagem.
        </p>
      </section>

      <section id="dados-coletados" className="scroll-mt-6 space-y-3">
        <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-xl font-bold text-[#091E26] border-b border-[#C5A059]/30 pb-2">
          2. Dados Pessoais Coletados
        </h2>
        <p className="text-sm sm:text-[15px] leading-relaxed text-[#334155]">
          Coletamos apenas os dados estritamente necessários para efetuar reservas, cumprir exigências
          legais de hospedagem e proporcionar uma estadia segura:
        </p>
        <ul role="list" className="space-y-2.5 text-sm sm:text-[15px] text-[#334155] pl-1">
          <li className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-[#0F3D4C] shrink-0 mt-1" aria-hidden="true" />
            <span>
              <strong className="text-[#091E26]">Dados cadastrais e de reserva:</strong> nome completo, CPF ou
              passaporte, data de nascimento, nacionalidade, gênero, profissão, endereço residencial, telefone/WhatsApp e e-mail.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-[#0F3D4C] shrink-0 mt-1" aria-hidden="true" />
            <span>
              <strong className="text-[#091E26]">Check-in digital, FNRH e segurança condominial:</strong> foto de
              documento oficial de identidade (frente e verso) dos ocupantes, selfie de validação do titular, assinatura
              digital dos termos de hospedagem e, quando aplicável, modelo, cor e placa do veículo para liberação da garagem.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-[#0F3D4C] shrink-0 mt-1" aria-hidden="true" />
            <span>
              <strong className="text-[#091E26]">Dados corporativos e fiscais:</strong> razão social, CNPJ, endereço
              fiscal e e-mail financeiro de empresas ou agências parceiras para emissão de Nota Fiscal de Serviços
              Eletrônica (NFS-e Nacional) e boletos/PIX.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-[#0F3D4C] shrink-0 mt-1" aria-hidden="true" />
            <span>
              <strong className="text-[#091E26]">Registros de estadia e atendimento:</strong> preferências de café da
              manhã, consumo de frigobar, histórico de mensagens nos canais oficiais (WhatsApp e e-mail) e pesquisas de
              satisfação pós-estadia.
            </span>
          </li>
        </ul>
      </section>

      <section id="finalidades" className="scroll-mt-6 space-y-3">
        <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-xl font-bold text-[#091E26] border-b border-[#C5A059]/30 pb-2">
          3. Finalidades e Bases Legais (LGPD)
        </h2>
        <p className="text-sm sm:text-[15px] leading-relaxed text-[#334155]">
          Tratamos seus dados com respaldo nas bases legais previstas no Art. 7º da LGPD:
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1">
          <div className="rounded-xl bg-[#F8FAFC] border border-slate-200 p-4 space-y-1.5">
            <h3 className="font-['Plus_Jakarta_Sans',sans-serif] text-sm font-bold text-[#0F3D4C]">
              Execução de Contrato
            </h3>
            <p className="text-xs sm:text-sm text-[#475569] leading-relaxed">
              Gestão da reserva, envio de instruções de acesso, preparo do flat, entrega de café da manhã,
              atendimento 24h e processamento de pagamentos (PIX, cartão ou faturamento corporativo).
            </p>
          </div>
          <div className="rounded-xl bg-[#F8FAFC] border border-slate-200 p-4 space-y-1.5">
            <h3 className="font-['Plus_Jakarta_Sans',sans-serif] text-sm font-bold text-[#0F3D4C]">
              Obrigação Legal e Regulatória
            </h3>
            <p className="text-xs sm:text-sm text-[#475569] leading-relaxed">
              Preenchimento e transmissão da Ficha Nacional de Registro de Hóspedes (FNRH — Ministério do
              Turismo/Serpro) e emissão obrigatória de NFS-e Nacional e escrituração fiscal.
            </p>
          </div>
          <div className="rounded-xl bg-[#F8FAFC] border border-slate-200 p-4 space-y-1.5">
            <h3 className="font-['Plus_Jakarta_Sans',sans-serif] text-sm font-bold text-[#0F3D4C]">
              Segurança e Prevenção à Fraude
            </h3>
            <p className="text-xs sm:text-sm text-[#475569] leading-relaxed">
              Validação de identidade no pré-check-in digital e controle de acesso de hóspedes, visitantes e
              veículos junto à portaria 24h do Edifício Soho Residence Service.
            </p>
          </div>
          <div className="rounded-xl bg-[#F8FAFC] border border-slate-200 p-4 space-y-1.5">
            <h3 className="font-['Plus_Jakarta_Sans',sans-serif] text-sm font-bold text-[#0F3D4C]">
              Legítimo Interesse e Melhoria Contínua
            </h3>
            <p className="text-xs sm:text-sm text-[#475569] leading-relaxed">
              Pesquisa de satisfação pós-check-out, suporte operacional ao hóspede recorrente e aprimoramento
              da qualidade das acomodações, sempre com opção de descadastramento imediato.
            </p>
          </div>
        </div>
      </section>

      <section id="apis-google" className="scroll-mt-6 space-y-3">
        <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-xl font-bold text-[#091E26] border-b border-[#C5A059]/30 pb-2">
          4. Uso de APIs e Serviços do Google (OAuth 2.0)
        </h2>
        <div className="rounded-xl bg-[#0F3D4C]/[0.04] border border-[#0F3D4C]/20 p-4 sm:p-5 space-y-3">
          <p className="text-sm sm:text-[15px] leading-relaxed text-[#334155]">
            A plataforma <strong className="text-[#091E26]">corpflats.com.br</strong> integra serviços oficiais
            do Google exclusivamente para melhorar a experiência do usuário e a gestão administrativa própria da CorpFlats:
          </p>
          <ul role="list" className="space-y-2 text-sm text-[#334155]">
            <li className="flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-[#0F3D4C] shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong className="text-[#091E26]">Login com Google (Área do Cliente):</strong> quando o cliente opta
                por acessar <span translate="no">/minha-conta</span> usando sua conta Google, recebemos apenas nome,
                endereço de e-mail e foto de perfil para autenticar a sessão e localizar suas reservas.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-[#0F3D4C] shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong className="text-[#091E26]">Google Business Profile API (uso administrativo próprio):</strong>{" "}
                utilizada exclusivamente pela conta administradora autorizada da CorpFlats para ler e exibir em nosso
                site oficial as avaliações públicas verificadas da ficha institucional da CorpFlats no Google e monitorar
                a qualidade do atendimento.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-[#0F3D4C] shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong className="text-[#091E26]">Google Maps & Places:</strong> utilizado para exibir a localização
                do Edifício Soho Residence Service, rotas e pontos de referência próximos.
              </span>
            </li>
          </ul>
          <p className="text-xs sm:text-sm leading-relaxed text-[#1E293B] font-medium pt-2 border-t border-[#0F3D4C]/15">
            A CorpFlats não comercializa, aluga nem transfere dados obtidos por meio das APIs do Google para terceiros
            para fins de publicidade. O uso e a transferência pela plataforma CorpFlats de informações recebidas das APIs
            do Google aderem integralmente à{" "}
            <a
              href="https://developers.google.com/terms/api-services-user-data-policy"
              target="_blank"
              rel="noreferrer"
              className="text-[#0F3D4C] font-semibold underline hover:text-[#091E26]"
            >
              Google API Services User Data Policy
            </a>
            , incluindo os requisitos de <span lang="en">Limited Use</span>.
          </p>
        </div>
      </section>

      <section id="compartilhamento" className="scroll-mt-6 space-y-3">
        <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-xl font-bold text-[#091E26] border-b border-[#C5A059]/30 pb-2">
          5. Compartilhamento de Dados
        </h2>
        <p className="text-sm sm:text-[15px] leading-relaxed text-[#334155]">
          Não vendemos dados pessoais sob nenhuma hipótese. O compartilhamento ocorre apenas quando estritamente
          necessário à execução da estadia ou por determinação legal:
        </p>
        <ul role="list" className="list-disc pl-5 space-y-2 text-sm sm:text-[15px] text-[#334155]">
          <li>
            <strong className="text-[#091E26]">Condomínio Edifício Soho Residence Service:</strong> nome, documento e
            placa do veículo para identificação na recepção 24h, entrega do cartão NFC e liberação de estacionamento.
          </li>
          <li>
            <strong className="text-[#091E26]">Órgãos Públicos:</strong> Ministério do Turismo / Serpro (FNRH) e
            Prefeitura / Portal Nacional de NFS-e para emissão de notas fiscais de hospedagem.
          </li>
          <li>
            <strong className="text-[#091E26]">Instituições Financeiras e Pagamentos:</strong> Banco Inter e
            operadoras de cartão para liquidação de PIX, boletos e transações de crédito/débito.
          </li>
          <li>
            <strong className="text-[#091E26]">Empresas e Agências Contratantes (B2B):</strong> confirmação de
            hospedagem, faturas e notas fiscais vinculadas a reservas corporativas.
          </li>
          <li>
            <strong className="text-[#091E26]">Provedores Tecnológicos:</strong> hospedagem em nuvem com criptografia,
            e-mail transacional e plataforma oficial de mensageria WhatsApp para envio de confirmações e suporte.
          </li>
        </ul>
      </section>

      <section id="cookies" className="scroll-mt-6 space-y-3">
        <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-xl font-bold text-[#091E26] border-b border-[#C5A059]/30 pb-2">
          6. Cookies e Métricas de Navegação
        </h2>
        <p className="text-sm sm:text-[15px] leading-relaxed text-[#334155]">
          Utilizamos cookies estritamente necessários para manter sessões autenticadas, preservar datas selecionadas
          no motor de reservas e garantir segurança contra acessos indevidos. Também podemos utilizar ferramentas de
          medição de desempenho (como Google Analytics / Google Ads) em páginas públicas de marketing para compreender
          a origem de visitas e melhorar o site. Você pode gerenciar ou bloquear cookies a qualquer momento nas
          configurações do seu navegador.
        </p>
      </section>

      <section id="seguranca-retencao" className="scroll-mt-6 space-y-3">
        <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-xl font-bold text-[#091E26] border-b border-[#C5A059]/30 pb-2">
          7. Segurança da Informação e Prazo de Retenção
        </h2>
        <p className="text-sm sm:text-[15px] leading-relaxed text-[#334155]">
          Adotamos medidas técnicas e administrativas adequadas de proteção, incluindo tráfego integralmente
          criptografado via HTTPS/TLS, controle de acesso autenticado por perfil funcional, segregação de links
          individuais de hóspedes e backups seguros em banco de dados.
        </p>
        <p className="text-sm sm:text-[15px] leading-relaxed text-[#334155]">
          Os dados são mantidos apenas pelo período necessário para cumprir as finalidades descritas ou prazos
          legais obrigatórios — em especial o prazo de 5 (cinco) anos para documentos fiscais e contábeis previsto no
          Código Tributário Nacional e obrigações regulatórias da FNRH. Encerrada a necessidade legal, os dados podem
          ser eliminados ou anonimizados mediante solicitação do titular.
        </p>
      </section>

      <section id="direitos-titular" className="scroll-mt-6 space-y-3">
        <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-xl font-bold text-[#091E26] border-b border-[#C5A059]/30 pb-2">
          8. Direitos do Titular e Canal de Atendimento LGPD
        </h2>
        <p className="text-sm sm:text-[15px] leading-relaxed text-[#334155]">
          Nos termos do Art. 18 da LGPD, você pode solicitar a qualquer momento: confirmação da existência de
          tratamento, acesso aos dados, correção de dados incompletos ou desatualizados, anonimização, bloqueio ou
          eliminação de dados desnecessários, portabilidade e revogação de consentimento.
        </p>
        <p className="text-sm sm:text-[15px] leading-relaxed text-[#334155]">
          Para exercer seus direitos ou esclarecer dúvidas sobre esta Política de Privacidade, entre em contato com o
          nosso Canal de Privacidade (Encarregado de Dados / DPO) pelo e-mail{" "}
          <a
            href={`mailto:${OFFICIAL_COMPANY.email}`}
            className="text-[#0F3D4C] font-semibold underline hover:text-[#091E26]"
            translate="no"
          >
            {OFFICIAL_COMPANY.email}
          </a>{" "}
          ou pelo WhatsApp 24h{" "}
          <a
            href={OFFICIAL_COMPANY.whatsappHref}
            target="_blank"
            rel="noreferrer"
            className="text-[#0F3D4C] font-semibold underline hover:text-[#091E26]"
            translate="no"
          >
            {OFFICIAL_COMPANY.whatsappDisplay}
          </a>
          . Responderemos em até 15 dias corridos.
        </p>
      </section>
    </LegalDocumentLayout>
  );
}

const TERMS_SECTIONS: LegalSectionItem[] = [
  { id: "objeto", label: "Objeto e Natureza da Hospedagem" },
  { id: "reservas-pagamentos", label: "Reservas, Pagamentos e NFS-e" },
  { id: "checkin-acesso", label: "Check-in Digital, Horários e Acesso" },
  { id: "cancelamento", label: "Cancelamento e No-Show" },
  { id: "regras-casa", label: "Regras da Casa, Pets e Áreas Comuns" },
  { id: "limpeza-danos", label: "Limpeza, Acesso ao Flat e Responsabilidade" },
  { id: "uso-site", label: "Uso do Site e Portais Digitais" },
  { id: "foro", label: "Disposições Gerais e Foro" },
];

export function TermsOfServicePage() {
  return (
    <LegalDocumentLayout
      activePage="terms"
      pageTitle="Termos de Serviço | CorpFlats"
      badgeText="Termos de Serviço & Hospedagem"
      heading="Termos de Serviço e Condições de Hospedagem"
      lead="Condições gerais que regem a utilização do site corpflats.com.br, dos portais digitais de autoatendimento e das estadias realizadas nos flats administrados pela CorpFlats no Edifício Soho Residence Service."
      sections={TERMS_SECTIONS}
    >
      <section id="objeto" className="scroll-mt-6 space-y-3">
        <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-xl font-bold text-[#091E26] border-b border-[#C5A059]/30 pb-2">
          1. Objeto e Natureza da Locação por Temporada
        </h2>
        <p className="text-sm sm:text-[15px] leading-relaxed text-[#334155]">
          Estes Termos regulam o acesso ao site <strong className="text-[#091E26]">corpflats.com.br</strong> e a
          contratação de hospedagem / locação por temporada em apartamentos mobiliados administrados pela{" "}
          <strong className="text-[#091E26]" translate="no">
            {OFFICIAL_COMPANY.legalName}
          </strong>{" "}
          (CNPJ <span translate="no">{OFFICIAL_COMPANY.cnpj}</span>), situados no{" "}
          <strong className="text-[#091E26]">{OFFICIAL_COMPANY.building}</strong> — {OFFICIAL_COMPANY.address}.
        </p>
        <p className="text-sm sm:text-[15px] leading-relaxed text-[#334155]">
          As unidades são autônomas e de gestão privada da CorpFlats, destinadas exclusivamente a fins residenciais e
          temporários. A portaria e a recepção 24 horas do condomínio atuam na identificação, entrega e devolução dos
          cartões magnéticos NFC de acesso; todo atendimento de reserva, governança ou suporte é realizado diretamente
          pelos canais oficiais da CorpFlats.
        </p>
      </section>

      <section id="reservas-pagamentos" className="scroll-mt-6 space-y-3">
        <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-xl font-bold text-[#091E26] border-b border-[#C5A059]/30 pb-2">
          2. Reservas, Pagamentos e Emissão de NFS-e
        </h2>
        <ul role="list" className="space-y-2.5 text-sm sm:text-[15px] text-[#334155]">
          <li className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-[#0F3D4C] shrink-0 mt-1" aria-hidden="true" />
            <span>
              <strong className="text-[#091E26]">Confirmação da reserva:</strong> pré-reservas realizadas no site ou
              via WhatsApp permanecem bloqueadas pelo prazo informado na tela de pagamento e são confirmadas
              automaticamente após a compensação do PIX (com 5% de desconto na tarifa direta), aprovação no cartão de
              crédito ou faturamento corporativo B2B previamente aprovado.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-[#0F3D4C] shrink-0 mt-1" aria-hidden="true" />
            <span>
              <strong className="text-[#091E26]">Tarifas e café da manhã:</strong> o hóspede pode escolher entre a
              tarifa apenas hospedagem ou a tarifa com café da manhã servido no flat (entregue das 05:00 às 09:30,
              mediante seleção pelo link do cardápio digital).
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-[#0F3D4C] shrink-0 mt-1" aria-hidden="true" />
            <span>
              <strong className="text-[#091E26]">Nota Fiscal (NFS-e Nacional):</strong> emitida automaticamente para
              CPF ou CNPJ informado no cadastro da reserva ou solicitado no Portal do Hóspede / Solicitante.
            </span>
          </li>
        </ul>
      </section>

      <section id="checkin-acesso" className="scroll-mt-6 space-y-3">
        <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-xl font-bold text-[#091E26] border-b border-[#C5A059]/30 pb-2">
          3. Check-in Digital, Horários e Acesso ao Flat
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="rounded-xl bg-[#F8FAFC] border border-slate-200 p-4">
            <h3 className="font-['Plus_Jakarta_Sans',sans-serif] text-sm font-bold text-[#0F3D4C]">
              Check-in: a partir das 14:00
            </h3>
            <p className="mt-1 text-xs sm:text-sm text-[#475569] leading-relaxed">
              O número do flat e as instruções detalhadas de acesso são enviados até as 14:00 do dia da entrada. O
              cartão NFC é retirado diretamente na recepção 24 horas do Edifício Soho Residence.
            </p>
          </div>
          <div className="rounded-xl bg-[#F8FAFC] border border-slate-200 p-4">
            <h3 className="font-['Plus_Jakarta_Sans',sans-serif] text-sm font-bold text-[#0F3D4C]">
              Check-out: até as 12:00
            </h3>
            <p className="mt-1 text-xs sm:text-sm text-[#475569] leading-relaxed">
              Ao sair, desligue ar-condicionado, TV e fogão, feche janelas e torneiras, confirme o Check-out Expresso
              pelo celular (se desejar) e devolva o cartão NFC diretamente na recepção 24 horas.
            </p>
          </div>
        </div>
        <p className="text-sm sm:text-[15px] leading-relaxed text-[#334155]">
          <strong className="text-[#091E26]">Check-in Digital Obrigatório:</strong> o pagamento da reserva não isenta
          a conclusão prévia do check-in digital. Por norma de segurança do condomínio e exigência da FNRH, todos os
          ocupantes devem fornecer documento oficial com foto e o titular deve concluir a selfie de validação antes da
          retirada do cartão na portaria.
        </p>
      </section>

      <section id="cancelamento" className="scroll-mt-6 space-y-3">
        <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-xl font-bold text-[#091E26] border-b border-[#C5A059]/30 pb-2">
          4. Política de Cancelamento, No-Show e Saída Antecipada
        </h2>
        <ul role="list" className="list-disc pl-5 space-y-2 text-sm sm:text-[15px] text-[#334155]">
          <li>
            <strong className="text-[#091E26]">Cancelamento gratuito (até 24h antes do check-in):</strong> reembolso
            integral (100%) quando solicitado até 24 horas antes do horário oficial de check-in (ou seja, até as 14:00
            do dia anterior à data de entrada).
          </li>
          <li>
            <strong className="text-[#091E26]">Cancelamento fora do prazo e No-Show:</strong> cancelamentos com menos
            de 24 horas para o check-in (após as 14:00 do dia anterior) ou o não comparecimento na data reservada
            implicam retenção de 100% do valor total da reserva, sem direito a reembolso.
          </li>
          <li>
            <strong className="text-[#091E26]">Saída antecipada (Early Check-out):</strong> a desocupação antecipada
            por conveniência do hóspede não gera direito a reembolso ou crédito proporcional de diárias não utilizadas.
          </li>
        </ul>
      </section>

      <section id="regras-casa" className="scroll-mt-6 space-y-3">
        <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-xl font-bold text-[#091E26] border-b border-[#C5A059]/30 pb-2">
          5. Regras da Casa, Política Pet, Estacionamento e Áreas Comuns
        </h2>
        <ul role="list" className="space-y-2.5 text-sm sm:text-[15px] text-[#334155]">
          <li className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-[#0F3D4C] shrink-0 mt-1" aria-hidden="true" />
            <span>
              <strong className="text-[#091E26]">Capacidade e visitantes:</strong> limite máximo de até 3 pessoas no
              flat respeitando a capacidade contratada na reserva. Visitantes exigem cadastro prévio com documento, não
              podem pernoitar nem utilizar a área de lazer/cobertura. Menores de 18 anos só se hospedam acompanhados dos
              pais ou com autorização com firma reconhecida em cartório.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-[#0F3D4C] shrink-0 mt-1" aria-hidden="true" />
            <span>
              <strong className="text-[#091E26]">Política Pet:</strong> permitidos exclusivamente até 2 cães de pequeno
              porte (até 10 kg e até 35–40 cm de cernelha) mediante taxa de R$ 40,00 por cão por estadia. Nas áreas
              comuns o pet deve circular no colo, caixa ou guia curta, utilizando exclusivamente o elevador de serviço.
              Não é permitido dar banho no animal com enxoval do flat nem deixá-lo sozinho por longos períodos.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-[#0F3D4C] shrink-0 mt-1" aria-hidden="true" />
            <span>
              <strong className="text-[#091E26]">Áreas comuns (06:00 às 22:00):</strong> acesso à jacuzzi aquecida na
              cobertura, saunas seca e a vapor, academia climatizada, terraço panorâmico e salão de jogos (o edifício
              não possui piscina tradicional). Proibido consumo de alimentos/bebidas e som alto na jacuzzi, sauna e
              salão de jogos; na academia, uso exclusivo de fones de ouvido.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-[#0F3D4C] shrink-0 mt-1" aria-hidden="true" />
            <span>
              <strong className="text-[#091E26]">Estacionamento incluso:</strong> 1 vaga coberta gratuita em sistema
              rotativo por flat (sujeita à disponibilidade no momento da chegada), mediante informe prévio de modelo,
              cor e placa do veículo no check-in digital.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-[#0F3D4C] shrink-0 mt-1" aria-hidden="true" />
            <span>
              <strong className="text-[#091E26]">Proibição de fumo e silêncio:</strong> é estritamente proibido fumar
              (cigarros, vapes, pods, narguilés) ou utilizar substâncias ilícitas nos flats e dependências do prédio, bem
              como som alto em qualquer horário. O descumprimento sujeita o ocupante ao encerramento imediato da estadia
              sem reembolso e cobrança de higienização extraordinária/penalidades.
            </span>
          </li>
        </ul>
      </section>

      <section id="limpeza-danos" className="scroll-mt-6 space-y-3.5">
        <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-xl font-bold text-[#091E26] border-b border-[#C5A059]/30 pb-2">
          6. Limpeza, Acesso da Equipe ao Flat (Não Perturbe) e Responsabilidade por Avarias
        </h2>
        <p className="text-sm sm:text-[15px] leading-relaxed text-[#334155]">
          A diária padrão não inclui arrumação diária intermediária (salvo quando contratada à parte ou inclusa em
          plano/convênio corporativo); caso deseje limpeza extra com troca completa de enxoval durante a estadia, o
          serviço pode ser solicitado à parte pelo valor de R$ 70,00 por intervenção. A CorpFlats não cobra caução
          prévio, mas o titular da reserva responde civil e patrimonialmente por avarias a móveis, eletrodomésticos,
          manchas permanentes em enxoval, consumo de frigobar não quitado, multas condominiais ou extravio do cartão
          magnético NFC (taxa de 2ª via: R$ 15,00), nos termos dos Arts. 186 e 927 do Código Civil.
        </p>
        <div className="rounded-xl bg-[#FAF7F2] border border-[#C5A059]/45 p-4 space-y-2.5">
          <h3 className="font-['Plus_Jakarta_Sans',sans-serif] text-sm sm:text-[15px] font-bold text-[#091E26]">
            Acesso da Equipe Operacional ao Flat &amp; Modo Não Perturbe
          </h3>
          <ul role="list" className="space-y-2 text-xs sm:text-sm leading-relaxed text-[#334155]">
            <li className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#0F3D4C] shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong className="text-[#091E26]">Serviços operacionais no flat:</strong> durante a estadia, nossa
                equipe devidamente identificada poderá acessar o apartamento em horário operacional para{" "}
                <strong className="text-[#091E26]">conferência e reposição do frigobar</strong>,{" "}
                <strong className="text-[#091E26]">limpeza/arrumação</strong> (quando contratada ou inclusa no plano)
                e <strong className="text-[#091E26]">remoção das louças e bandejas do café da manhã</strong> (a partir
                das 10:00).
              </span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#0F3D4C] shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong className="text-[#091E26]">Privacidade via Modo Não Perturbe:</strong> caso o hóspede não deseje
                a entrada de colaboradores no flat, é necessário ativar o{" "}
                <strong className="text-[#091E26]">Modo Não Perturbe</strong> pelo Portal do Hóspede ou pela TV do
                apartamento (&ldquo;Apenas Hoje&rdquo; ou &ldquo;Durante Toda a Estadia&rdquo;).
              </span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#0F3D4C] shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong className="text-[#091E26]">Autorização padrão e exceções:</strong> caso o Modo Não Perturbe não
                esteja ativado, entende-se que o acesso da equipe para os serviços acima está autorizado — sempre
                precedido de batidas e anúncio verbal na porta (padrão hoteleiro). Enquanto o aviso estiver ativo, esses
                serviços internos ficam suspensos (mantendo-se normalmente a entrega do café da manhã agendado),
                ressalvado o acesso em casos de emergência, segurança, manutenção urgente ou conferência/limpeza após o
                check-out.
              </span>
            </li>
          </ul>
        </div>
      </section>

      <section id="uso-site" className="scroll-mt-6 space-y-3">
        <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-xl font-bold text-[#091E26] border-b border-[#C5A059]/30 pb-2">
          7. Uso do Site, Portais Digitais e Propriedade Intelectual
        </h2>
        <p className="text-sm sm:text-[15px] leading-relaxed text-[#334155]">
          Os links individuais do Portal do Hóspede, pré-check-in, café da manhã e área do cliente são pessoais e
          destinados à gestão da respectiva estadia. O usuário compromete-se a fornecer informações verdadeiras e a não
          realizar tentativas de acesso não autorizado, raspagem automatizada indevida ou interferência nos sistemas da
          CorpFlats. A marca <strong className="text-[#091E26]" translate="no">CorpFlats</strong>, sua identidade
          visual, fotografias e conteúdos publicados em <strong className="text-[#091E26]">corpflats.com.br</strong>{" "}
          são protegidos pela legislação de propriedade intelectual.
        </p>
        <p className="text-sm sm:text-[15px] leading-relaxed text-[#334155]">
          O tratamento de dados pessoais associado a estes Termos é regido pela nossa{" "}
          <Link href="/privacidade" className="text-[#0F3D4C] font-semibold underline hover:text-[#091E26]">
            Política de Privacidade
          </Link>
          .
        </p>
      </section>

      <section id="foro" className="scroll-mt-6 space-y-3">
        <h2 className="font-['Plus_Jakarta_Sans',sans-serif] text-xl font-bold text-[#091E26] border-b border-[#C5A059]/30 pb-2">
          8. Disposições Gerais, Alterações e Foro
        </h2>
        <p className="text-sm sm:text-[15px] leading-relaxed text-[#334155]">
          A CorpFlats pode atualizar estes Termos para refletir melhorias operacionais ou exigências legais, mantendo a
          data da última revisão sempre visível no topo desta página. Estes Termos são regidos pelas leis da República
          Federativa do Brasil, elegendo-se o Foro da Comarca de Campos dos Goytacazes/RJ para dirimir quaisquer
          controvérsias, ressalvado o foro de domicílio do consumidor quando aplicável nos termos do Código de Defesa
          do Consumidor.
        </p>
      </section>
    </LegalDocumentLayout>
  );
}

export default PrivacyPolicyPage;
