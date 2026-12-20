// Manifest PWA yang sama persis dengan app Worker; force-static
// wajib untuk static export (output: "export").
export const dynamic = "force-static";
export { default } from "../../src/app/manifest";
