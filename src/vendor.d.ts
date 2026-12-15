declare module 'foliate-js/epub.js' {
  export const EPUB: any
}
declare module 'foliate-js/epubcfi.js' {
  export function fromRange(range: Range): string
  export function joinIndir(...paths: string[]): string
}
declare module 'foliate-js/mobi.js' {
  export const MOBI: any
}
declare module 'foliate-js/fb2.js' {
  export const makeFB2: any
}
declare module 'mammoth/mammoth.browser.js' {
  export { convertToHtml } from 'mammoth'
}
