export interface BreakfastVisualItem {
  /** Valor exato enviado no payload do backend (NUNCA alterar). */
  value: string
  /** Slug do arquivo em /images/breakfast/<slug>.jpg */
  slug: string
  /** Micro-descrição editorial curta (3–5 palavras) exibida abaixo do título. */
  subtitle: string
}

export const BREAKFAST_COFFEE_ITEMS: BreakfastVisualItem[] = [
  { value: "Café com leite", slug: "cafe-com-leite", subtitle: "Cremoso, bule de café e leite" },
  { value: "Café", slug: "cafe-preto", subtitle: "Coado na hora, bem quentinho" },
]

export const BREAKFAST_OTHER_BEVERAGE_ITEMS: BreakfastVisualItem[] = [
  { value: "Suco de laranja", slug: "suco-laranja", subtitle: "Natural e geladinho" },
  { value: "Vitamina de banana com iogurte de morango", slug: "vitamina-banana-morango", subtitle: "Batida na hora, cremosa" },
  { value: "Achocolatado gelado", slug: "achocolatado-gelado", subtitle: "Refrescante e encorpado" },
  { value: "Água", slug: "agua", subtitle: "Mineral gelada" },
]

export const BREAKFAST_BREAD_ITEMS: BreakfastVisualItem[] = [
  { value: "Pão francês", slug: "pao-frances", subtitle: "Crocante, servido na cestinha" },
  { value: "Pão de queijo", slug: "pao-de-queijo", subtitle: "Quentinho e macio" },
]

export const BREAKFAST_ACCOMPANIMENT_ITEMS: BreakfastVisualItem[] = [
  { value: "Ovos mexidos", slug: "ovos-mexidos", subtitle: "Cremosos, preparados na hora" },
  { value: "Queijo mussarela", slug: "queijo-mussarela", subtitle: "Fatias frescas na porcelana" },
  { value: "Queijo prato", slug: "queijo-prato", subtitle: "Fatias macias e selecionadas" },
  { value: "Queijo Minas frescal", slug: "queijo-minas", subtitle: "Leve e fresquinho" },
  { value: "Presunto", slug: "presunto", subtitle: "Fatias frescas em rolinhos" },
  { value: "Peito de Peru", slug: "peito-de-peru", subtitle: "Fatias leves em rolinhos" },
]

export const BREAKFAST_COMPLEMENT_ITEMS: BreakfastVisualItem[] = [
  { value: "Manteiga", slug: "manteiga", subtitle: "Cremosa, ponto de passar" },
  { value: "Requeijão", slug: "requeijao", subtitle: "Tradicional e cremoso" },
]

export const BREAKFAST_SWEET_ITEMS: BreakfastVisualItem[] = [
  { value: "Bolo do dia", slug: "bolo-do-dia", subtitle: "Fatia caseira fresquinha" },
  { value: "Torradas amanteigadas", slug: "torradas-amanteigadas", subtitle: "Douradas e crocantes" },
  { value: "Casadinho (biscoito com goiabada)", slug: "casadinho-goiabada", subtitle: "Biscoito amanteigado com goiabada" },
]

export const BREAKFAST_FRUIT_ITEMS: BreakfastVisualItem[] = [
  { value: "Salada de frutas", slug: "salada-de-frutas", subtitle: "Mix fresco picado na hora" },
  { value: "Mamão", slug: "mamao", subtitle: "Doce e fatiado (opção com mel)" },
  { value: "Banana", slug: "banana", subtitle: "Selecionada do dia" },
  { value: "Maçã", slug: "maca", subtitle: "Fresca e higienizada" },
]

export const BREAKFAST_SWEETENER_OPTIONS = [
  "Açúcar",
  "Adoçante",
  "Ambos",
  "Nenhum",
] as const

export const BREAKFAST_CATEGORY_ANCHORS = [
  { id: "cat-cafe", label: "Café" },
  { id: "cat-bebidas", label: "Bebidas" },
  { id: "cat-paes", label: "Pães" },
  { id: "cat-acomp", label: "Frios & Ovos" },
  { id: "cat-comp", label: "Complementos" },
  { id: "cat-doces", label: "Doces" },
  { id: "cat-frutas", label: "Frutas" },
  { id: "cat-adocante", label: "Adoçante" },
] as const

export const BREAKFAST_CUSTOM_MOSAIC_SLUGS = [
  "cafe-com-leite",
  "pao-de-queijo",
  "ovos-mexidos",
  "salada-de-frutas",
] as const
