import type { Request, Response, NextFunction, Router } from "express";

type RouterModule = { default: Router };

export function lazyRouter(loader: () => Promise<RouterModule>) {
    let routerPromise: Promise<Router> | null = null;

    return (req: Request, res: Response, next: NextFunction) => {
        if (!routerPromise) {
            routerPromise = loader().then((mod) => mod.default);
        }
        routerPromise.then((router) => router(req, res, next)).catch(next);
    };
}