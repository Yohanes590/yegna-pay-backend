export declare const MAX_BLOG_IMAGE_BYTES: number;
export declare const ALLOWED_BLOG_IMAGE_MIMES: Set<string>;
export interface R2StorageConfig {
    accessKeyId: string;
    secretAccessKey: string;
    endpointOrigin: string;
    endpointHost: string;
    bucket: string;
    publicUrl: string;
}
export type R2UploadResult = {
    ok: true;
    imageKey: string;
    imageUrl: string;
    mimeType: string;
    size: number;
} | {
    ok: false;
    status: 400 | 500 | 502;
    error: string;
};
export type R2GetResult = {
    ok: true;
    buffer: Buffer;
    contentType: string;
    etag?: string;
} | {
    ok: false;
    status: 400 | 404 | 500 | 502;
    error: string;
};
export type R2DeleteResult = {
    ok: true;
} | {
    ok: false;
    status: 400 | 500 | 502;
    error: string;
};
export declare class BlogImageValidationError extends Error {
    constructor(message: string);
}
export declare function isSafeBlogImageFileName(fileName: string): boolean;
export declare function isSafeBlogImageKey(objectKey: string): boolean;
export declare function getR2StorageConfig(): R2StorageConfig | null;
export declare function buildBlogImageUrl(objectKey: string, config: R2StorageConfig): string;
export declare function uploadBlogImageToR2(buffer: Buffer, options?: {
    mimetype?: string;
    slugOrTitle?: string;
}): Promise<R2UploadResult>;
export declare function getBlogImageFromR2(objectKey: string): Promise<R2GetResult>;
export declare function deleteBlogImageFromR2(objectKey: string): Promise<R2DeleteResult>;
//# sourceMappingURL=r2-storage.d.ts.map