/** Text as it is compared in a search: without accents and capitals. */
export const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** Whether any of the fields contains the query, accents and capitals aside. */
export const matches = (query: string, ...fields: string[]): boolean => fields.some(field => plain(field).includes(plain(query.trim())))
