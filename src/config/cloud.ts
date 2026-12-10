/**
 * Облако для QR-кода на мокапе (Supabase Storage).
 * Адрес проекта и публичный ключ (anon / publishable) — не секрет: они всё равно видны в коде сайта.
 * Секретный ключ (service_role / secret) сюда класть нельзя.
 * Пока поля пустые, мокап делается без QR-кода.
 */
export const CLOUD = {
  url: '',
  anonKey: '',
  bucket: 'designs',
}

export const cloudEnabled = () => Boolean(CLOUD.url && CLOUD.anonKey)
