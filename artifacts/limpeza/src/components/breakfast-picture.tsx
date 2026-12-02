import React, { useState } from "react"
import { Coffee } from "lucide-react"

export interface BreakfastItemPictureProps {
  slug: string
  alt: string
  sizes?: string
  className?: string
}

/**
 * Componente ultraleve para os 23 itens do cardápio personalizado do Café da Manhã.
 * Serve variantes estáticas AVIF -> WebP -> JPG (320w / 640w) com loading="lazy",
 * decoding="async" e dimensões explícitas 4:3 (zero CLS).
 */
export function BreakfastItemPicture({
  slug,
  alt,
  sizes = "(max-width: 640px) 46vw, 240px",
  className = "w-full h-full object-cover",
}: BreakfastItemPictureProps) {
  const [failed, setFailed] = useState(false)

  if (failed) {
    return (
      <div className="w-full h-full bg-[#F4EFE7] flex items-center justify-center text-[#0F3D4C]/40">
        <Coffee className="w-6 h-6" />
      </div>
    )
  }

  return (
    <picture className="contents">
      <source
        type="image/avif"
        srcSet={`/images/breakfast/${slug}-320w.avif 320w, /images/breakfast/${slug}-640w.avif 640w`}
        sizes={sizes}
      />
      <source
        type="image/webp"
        srcSet={`/images/breakfast/${slug}-320w.webp 320w, /images/breakfast/${slug}-640w.webp 640w`}
        sizes={sizes}
      />
      <img
        src={`/images/breakfast/${slug}.jpg`}
        alt={alt}
        width={320}
        height={240}
        loading="lazy"
        decoding="async"
        className={className}
        onError={() => setFailed(true)}
      />
    </picture>
  )
}

/**
 * Imagem LCP da Capa (Hero) usando foto real da mesa no Edifício Soho Residence.
 * Sempre com fetchpriority="high" e sem loading="lazy" para pintura instantânea.
 */
export function BreakfastHeroPicture({
  className = "w-full h-full object-cover object-[center_62%]",
}: {
  className?: string
}) {
  return (
    <picture className="contents">
      <source
        type="image/avif"
        srcSet="/photos/soho/cafe-mesa-quarto-640w.avif 640w, /photos/soho/cafe-mesa-quarto-1024w.avif 1024w, /photos/soho/cafe-mesa-quarto-1600w.avif 1600w"
        sizes="100vw"
      />
      <source
        type="image/webp"
        srcSet="/photos/soho/cafe-mesa-quarto-640w.webp 640w, /photos/soho/cafe-mesa-quarto-1024w.webp 1024w, /photos/soho/cafe-mesa-quarto-1600w.webp 1600w"
        sizes="100vw"
      />
      <img
        src="/photos/soho/cafe-mesa-quarto.jpg"
        alt="Café da Manhã CorpFlats no Edifício Soho Residence"
        width={1600}
        height={1067}
        {...({ fetchpriority: "high" } as any)}
        decoding="async"
        className={className}
      />
    </picture>
  )
}

/**
 * Foto real da mesa completa do Café Padrão CorpFlats (card principal + lightbox).
 */
export function BreakfastStandardPicture({
  sizes = "(max-width: 640px) 94vw, 440px",
  className = "w-full h-full object-cover",
  loading = "eager",
}: {
  sizes?: string
  className?: string
  loading?: "eager" | "lazy"
}) {
  return (
    <picture className="contents">
      <source
        type="image/avif"
        srcSet="/photos/soho/cafe-mesa-close-320w.avif 320w, /photos/soho/cafe-mesa-close-640w.avif 640w, /photos/soho/cafe-mesa-close-1024w.avif 1024w"
        sizes={sizes}
      />
      <source
        type="image/webp"
        srcSet="/photos/soho/cafe-mesa-close-160w.webp 160w, /photos/soho/cafe-mesa-close-640w.webp 640w"
        sizes={sizes}
      />
      <img
        src="/photos/soho/cafe-mesa-close.jpg"
        alt="Mesa completa do Café Padrão CorpFlats no Edifício Soho"
        width={1200}
        height={675}
        loading={loading}
        decoding="async"
        className={className}
      />
    </picture>
  )
}
