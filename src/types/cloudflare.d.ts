export {};

declare global {
  interface ProductImagesBinding {
    get(key: string): Promise<{
      body: ReadableStream | null;
      httpMetadata?: { contentType?: string };
      writeHttpMetadata(headers: Headers): void;
    } | null>;
    put(key: string, value: ArrayBuffer, options: {
      httpMetadata: { contentType: string; cacheControl: string };
    }): Promise<unknown>;
    delete(key: string): Promise<void>;
  }

  interface CloudflareEnv {
    PRODUCT_IMAGES: ProductImagesBinding;
  }
}
