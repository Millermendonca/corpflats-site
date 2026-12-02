import React from "react"

export interface MinibarHeroPictureProps {
  className?: string
}

/**
 * Imagem LCP da Capa (Hero) oficial do Portal do Frigobar CorpFlats (Hero A).
 * Serve variantes estáticas AVIF -> WebP -> JPG (640w / 1024w / 1600w) com
 * fetchpriority="high" e sem loading="lazy" para pintura instantânea.
 */
export function MinibarHeroPicture({
  className = "w-full h-full object-cover object-center",
}: MinibarHeroPictureProps) {
  return (
    <picture className="contents">
      <source
        type="image/avif"
        srcSet="/images/frigobar/hero-frigobar-a-640w.avif 640w, /images/frigobar/hero-frigobar-a-1024w.avif 1024w, /images/frigobar/hero-frigobar-a-1600w.avif 1600w"
        sizes="100vw"
      />
      <source
        type="image/webp"
        srcSet="/images/frigobar/hero-frigobar-a-640w.webp 640w, /images/frigobar/hero-frigobar-a-1024w.webp 1024w, /images/frigobar/hero-frigobar-a-1600w.webp 1600w"
        sizes="100vw"
      />
      <img
        src="/images/frigobar/hero-frigobar-a.jpg"
        alt="Frigobar CorpFlats no Edifício Soho Residence"
        width={1600}
        height={1067}
        {...({ fetchpriority: "high" } as any)}
        decoding="async"
        className={className}
      />
    </picture>
  )
}
