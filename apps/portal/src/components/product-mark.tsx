import type { ReactNode } from 'react';

/** The apps and the group, as their artwork is copied into `public/branding/<brand>/` (sync:brand). */
export type Brand = 'docs' | 'work' | 'school' | 'group';

const BRANDS: readonly string[] = ['docs', 'work', 'school', 'group'];

/**
 * An app shown by the Munaxa symbol in that app's colour, on a tile tinted to match (owner,
 * 17 Dec 2026: "use munaxa logo with color of the products"). Decorative next to the app's name,
 * so it is hidden from screen readers unless `label` is given.
 */
export function ProductMark({
  product,
  size = 40,
  label,
}: {
  product: string;
  size?: number;
  label?: string;
}): ReactNode {
  const brand = BRANDS.includes(product) ? product : 'group';
  const inner = Math.round(size * 0.62);
  return (
    <span
      className="product-mark"
      data-product={brand}
      style={{ width: size, height: size }}
      {...(label === undefined ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label })}
    >
      {/* The approved symbol file as copied from @munaxa/platform (sync:brand). `ProductLogo` is
          not used: it needs a BrandProvider and draws no group mark. */}
      <img src={`/branding/${brand}/logos/symbol.png`} alt="" width={inner} height={inner} />
    </span>
  );
}
