import RequesterPortal from "@/pages/requester-portal"

export function isValidBrazilianCpf(rawCpf: string): boolean {
  const cpf = String(rawCpf || "").replace(/\D/g, "")
  if (cpf.length !== 11) return false
  if (/^(\d)\1{10}$/.test(cpf)) return false
  let sum = 0
  for (let i = 0; i < 9; i++) {
    sum += parseInt(cpf.charAt(i), 10) * (10 - i)
  }
  let rev = 11 - (sum % 11)
  if (rev === 10 || rev === 11) rev = 0
  if (rev !== parseInt(cpf.charAt(9), 10)) return false
  sum = 0
  for (let i = 0; i < 10; i++) {
    sum += parseInt(cpf.charAt(i), 10) * (11 - i)
  }
  rev = 11 - (sum % 11)
  if (rev === 10 || rev === 11) rev = 0
  if (rev !== parseInt(cpf.charAt(10), 10)) return false
  return true
}

/**
 * Compara dois telefones ignorando formatação, DDI 55 opcional e variação de 8/9 dígitos locais.
 */
export function phonesMatchBr(phoneA?: string | null, phoneB?: string | null): boolean {
  const cleanDigits = (raw?: string | null) => {
    let d = String(raw || "").replace(/\D/g, "")
    while (d.startsWith("0")) d = d.slice(1)
    return d
  }
  const a = cleanDigits(phoneA)
  const b = cleanDigits(phoneB)
  if (a.length < 8 || b.length < 8) return false
  if (a === b) return true
  if (a.slice(-8) !== b.slice(-8)) return false
  const getDdd = (d: string) => {
    if (d.startsWith("55") && (d.length === 12 || d.length === 13)) return d.slice(2, 4)
    if (d.length === 10 || d.length === 11) return d.slice(0, 2)
    return null
  }
  const dddA = getDdd(a)
  const dddB = getDdd(b)
  if (dddA && dddB && dddA !== dddB) return false
  return true
}

/**
 * Wrapper de compatibilidade retroativa:
 * Todas as rotas antigas de credenciamento foram unificadas no Portal do Solicitante (/solicitante/:code).
 */
export default function AgencyGuestCredential() {
  return <RequesterPortal />
}
