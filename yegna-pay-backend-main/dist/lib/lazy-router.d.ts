import type { Request, Response, NextFunction, Router } from "express";
type RouterModule = {
    default: Router;
};
export declare function lazyRouter(loader: () => Promise<RouterModule>): (req: Request, res: Response, next: NextFunction) => void;
export {};
//# sourceMappingURL=lazy-router.d.ts.map