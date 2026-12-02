import React from "react"

export interface PortalHeroPictureProps {
  className?: string
}

/**
 * Imagem LCP da Capa (Hero) do Portal do Hóspede CorpFlats.
 * Reutiliza a fotografia real otimizada do flat Soho (02-flat-integrado: ~10.2 KB em 640w AVIF)
 * com fetchpriority="high" e sem loading="lazy" para pintura instantânea.
 */
export function PortalHeroPicture({
  className = "w-full h-full object-cover object-center",
}: PortalHeroPictureProps) {
  return (
    <picture className="contents">
      <source
        type="image/avif"
        srcSet="/photos/soho/02-flat-integrado-640w.avif 640w, /photos/soho/02-flat-integrado-1024w.avif 1024w, /photos/soho/02-flat-integrado-1600w.avif 1600w"
        sizes="100vw"
      />
      <source
        type="image/webp"
        srcSet="/photos/soho/02-flat-integrado-640w.webp 640w, /photos/soho/02-flat-integrado-1024w.webp 1024w, /photos/soho/02-flat-integrado-1600w.webp 1600w"
        sizes="100vw"
      />
      <img
        src="/photos/soho/02-flat-integrado.jpg"
        alt="Interior do Flat Studio Executivo CorpFlats no Edifício Soho Residence"
        width={1600}
        height={1067}
        {...({ fetchpriority: "high" } as any)}
        decoding="async"
        className={className}
      />
    </picture>
  )
}
