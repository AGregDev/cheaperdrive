// Files bundled into the Worker by the `rules` in wrangler.jsonc.

declare module "*.css" {
  const text: string;
  export default text;
}

declare module "*.woff2" {
  const bytes: ArrayBuffer;
  export default bytes;
}
