import { fmt } from '../i18n'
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

/** Изделие с полом в порядке слов языка: «Футболка мужская», «Men's t-shirt». */
export function garmentName(t: Dict, product: GarmentProduct, kind: GarmentKind) {
  const P = productName(t, product)
  const K = kindName(t, kind, product)
  return fmt(t.garmentName, { Product: P, product: P.toLowerCase(), Kind: K, kind: K.toLowerCase() })
}

/** «Свитшот мужской M · оверсайз» — для файлов, листа и подписей. */
export function garmentLabel(t: Dict, g: { kind: GarmentKind; size: string; fit: string; product?: GarmentProduct }) {
  // у шоппера нет кроя и размеров
  if (g.product === 'bag') return productName(t, g.product)
  const fit = g.fit === 'fitted' ? t.fitFitted : t.fitOversize
  return `${garmentName(t, g.product ?? 'tshirt', g.kind)} ${g.size} · ${fit}`
}
