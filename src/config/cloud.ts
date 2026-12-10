/**
 * Облако для QR-кода на мокапе (Cloudinary, публичная загрузка без подписи).
 * Имя облака и пресет загрузки — не секрет: они всё равно видны в коде сайта.
 * API Secret сюда класть нельзя.
 * Пресет должен быть Unsigned. Если поля пустые, мокап делается без QR-кода.
 */
export const CLOUD = {
  cloudName: 'zxb2abfr',
  uploadPreset: 'tshirts_designs',
}

export const cloudEnabled = () => Boolean(CLOUD.cloudName && CLOUD.uploadPreset)
