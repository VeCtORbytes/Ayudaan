import { Router } from "express";
import { defaultLoginRouter } from "../auth/default-login.js";
import { orgLoginRouter } from "../auth/org-login.js";
import { devLoginRouter } from "../auth/dev-login.js";
import { postsRouter } from "./posts.js";
import { proofRouter } from "./proof.js";
import { usersRouter } from "./users.js";
import { organizationsRouter } from "./organizations.js";
import { interactionsRouter } from "./interactions.js";
import { adminActionsRouter } from "../admin-actions.js";
import { milestonesRouter } from "./milestones.js";
import { paymentsRouter } from "./payments.js";
import { payoutsRouter } from "./payouts.js";

export const rootRouter = Router();

rootRouter.use(defaultLoginRouter);
rootRouter.use(orgLoginRouter);
rootRouter.use(postsRouter);
rootRouter.use(proofRouter);
rootRouter.use(usersRouter);
rootRouter.use(organizationsRouter);
rootRouter.use(interactionsRouter);
rootRouter.use(adminActionsRouter);
rootRouter.use(milestonesRouter);
rootRouter.use(paymentsRouter);
rootRouter.use(payoutsRouter);

// Isolated on purpose (spec section 9/13) — comment out or remove this one
// line to strip dev-only auth from a production or public build entirely.
rootRouter.use(devLoginRouter);

rootRouter.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});
