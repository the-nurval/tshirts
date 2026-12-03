// Все тексты интерфейса. Новый язык — копия этого файла с тем же набором ключей.
export const ru = {
  appTitle: 'Конструктор принтов',
  fabricSection: 'Ткань',
  fabricColor: 'Цвет ткани',
  fabricColorHex: 'HEX-код цвета',
  fabricColorInvalid: 'Формат: #RRGGBB',
  loadingModel: 'Загрузка модели…',
  viewerHint: 'Вращайте мышью или пальцем',
} as const

export type Dict = { [K in keyof typeof ru]: string }
