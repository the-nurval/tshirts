import type { Dict } from '../i18n/ru'
import type { GarmentKind, GarmentProduct } from '../config/garment'

/** Пол в нужном роде: «мужская футболка», «мужской свитшот». */
export function kindName(t: Dict, kind: GarmentKind, product: GarmentProduct = 'tshirt') {
  if (product === 'sweatshirt') return kind === 'men' ? t.kindMenM : t.kindWomenM
  return kind === 'men' ? t.kindMen : t.kindWomen
}

export function productName(t: Dict, product: GarmentProduct = 'tshirt') {
  const names: Record<GarmentProduct, string> = {
    tshirt: t.productTshirt,
    sweatshirt: t.productSweatshirt,
    hoodie: t.productHoodie,
    hoodie_oversize: t.productHoodieOversize,
    hoodie_zip: t.productHoodieZip,
    bag: t.productBag,
  }
  return names[product]
}

/** «Свитшот мужской M · оверсайз» — для файлов, листа и подписей. */
export function garmentLabel(t: Dict, g: { kind: GarmentKind; size: string; fit: string; product?: GarmentProduct }) {
  // у шоппера нет кроя и размеров
  if (g.product === 'bag') return productName(t, g.product)
  const fit = g.fit === 'fitted' ? t.fitFitted : t.fitOversize
  return `${productName(t, g.product)} ${kindName(t, g.kind, g.product).toLowerCase()} ${g.size} · ${fit}`
}
