import { eq } from "drizzle-orm";
import { Router } from "express";
import { db } from "../db/client.js";
import { orgMemberships, organizations, users } from "../db/schema.js";
import { hashPassword, verifyPassword } from "./password.js";
import { signOrgToken } from "./jwt.js";

const ORG_TYPES = ["ngo", "company"] as const;
const MIN_PASSWORD_LENGTH = 8;

const optionalText = (value: unknown, max: number) =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;

// Organizational Login surface (spec section 9) — NGOs and Companies.
// Org Admins and their invited Reviewers both authenticate here; role
// (admin vs reviewer) is resolved via org_memberships AFTER login, not by
// which endpoint was used (spec section 7, section 8 Interface
// Segregation).
export const orgLoginRouter = Router();

// Self sign-up for an NGO or company: creates (or reuses) the person's
// account, the organization, and an admin membership in one transaction,
// then logs them straight in. The org starts "unverified" and shows up in
// the admin pending list until its documents are reviewed.
orgLoginRouter.post("/org-register", async (req, res) => {
  const { email, password, displayName, organizationName, orgType, darpanId, reg12a80g } = req.body ?? {};

  if (typeof email !== "string" || !email.includes("@")) {
    res.status(400).json({ message: "A valid email is required." });
    return;
  }
  if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) {
    res.status(400).json({ message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.` });
    return;
  }
  if (typeof organizationName !== "string" || !organizationName.trim()) {
    res.status(400).json({ message: "Organization name is required." });
    return;
  }
  if (!ORG_TYPES.includes(orgType)) {
    res.status(400).json({ message: 'orgType must be "ngo" or "company".' });
    return;
  }

  // A person may already have an individual account with this email (a
  // donor who also runs an NGO). Reuse it, but only if they prove it's
  // theirs with the right password.
  const [existing] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (existing && !(await verifyPassword(password, existing.passwordHash))) {
    res.status(409).json({
      message: "An account with this email already exists. Use its password to add an organization to it.",
    });
    return;
  }

  const result = await db.transaction(async (tx) => {
    const userId =
      existing?.id ??
      (
        await tx
          .insert(users)
          .values({
            email,
            displayName: optionalText(displayName, 255),
            passwordHash: await hashPassword(password),
          })
          .returning({ id: users.id })
      )[0].id;

    const [org] = await tx
      .insert(organizations)
      .values({
        name: organizationName.trim().slice(0, 255),
        orgType,
        darpanId: optionalText(darpanId, 64),
        reg12a80g: optionalText(reg12a80g, 64),
      })
      .returning({ id: organizations.id, name: organizations.name });

    await tx.insert(orgMemberships).values({ organizationId: org.id, userId, role: "admin" });
    return { userId, org };
  });

  const token = signOrgToken({ userId: result.userId, organizationId: result.org.id, role: "admin" });
  res.status(201).json({
    token,
    organization: { id: result.org.id, name: result.org.name, role: "admin" },
  });
});

orgLoginRouter.post("/org-login", async (req, res) => {
  const { email, password, organizationId } = req.body ?? {};
  if (!email || !password) {
    res.status(400).json({ message: "email and password are required." });
    return;
  }

  const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    res.status(401).json({ message: "Invalid email or password." });
    return;
  }

  const memberships = await db
    .select({
      organizationId: orgMemberships.organizationId,
      role: orgMemberships.role,
      organizationName: organizations.name,
    })
    .from(orgMemberships)
    .innerJoin(organizations, eq(orgMemberships.organizationId, organizations.id))
    .where(eq(orgMemberships.userId, user.id));

  if (memberships.length === 0) {
    res.status(403).json({ message: "This account is not a member of any organization." });
    return;
  }

  let membership = memberships[0];
  if (organizationId) {
    const match = memberships.find((m) => m.organizationId === organizationId);
    if (!match) {
      res.status(403).json({ message: "Not a member of the requested organization." });
      return;
    }
    membership = match;
  } else if (memberships.length > 1) {
    // Multiple orgs and none specified — let the client choose rather
    // than silently picking one.
    res.status(300).json({
      message: "Multiple organizations found — specify organizationId.",
      organizations: memberships.map((m) => ({
        id: m.organizationId,
        name: m.organizationName,
        role: m.role,
      })),
    });
    return;
  }

  const token = signOrgToken({
    userId: user.id,
    organizationId: membership.organizationId,
    role: membership.role,
  });
  res.json({
    token,
    organization: { id: membership.organizationId, name: membership.organizationName, role: membership.role },
  });
});
