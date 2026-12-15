import { and, asc, eq, inArray } from "drizzle-orm";
import type { PublicPost } from "@ayudaan/shared-types";
import { db } from "../db/client.js";
import { milestones, organizations, posts, users } from "../db/schema.js";
import { milestoneRaised } from "./milestones.js";
import { payoutTotalsByMilestone } from "./payout-service.js";

// Completed ("closed") posts stay visible: a finished project with all its
// proof is exactly what donors should be able to see.
const VISIBLE_STATUSES: Array<PublicPost["status"]> = ["active", "funded", "closed"];

/**
 * Single Responsibility (spec section 8): builds public-facing Post DTOs
 * (joins author info from users/organizations) for API responses. Does
 * not write anything.
 */
export class PostQueryService {
  private toPublicPost(row: {
    id: number;
    authorUserId: number | null;
    authorOrganizationId: number | null;
    title: string;
    description: string;
    category: string | null;
    requestedAmount: string;
    raisedAmount: string;
    status: PublicPost["status"];
    authorUserDisplayName: string | null;
    authorUserEmail: string | null;
    authorUserTier: PublicPost["author"]["verificationTier"] | null;
    authorOrgName: string | null;
    authorOrgTier: PublicPost["author"]["verificationTier"] | null;
  }): PublicPost {
    return {
      id: row.id,
      authorUserId: row.authorUserId,
      authorOrganizationId: row.authorOrganizationId,
      author: row.authorOrgName
        ? {
            displayName: row.authorOrgName,
            kind: "organization",
            verificationTier: row.authorOrgTier ?? "unverified",
          }
        : {
            displayName: row.authorUserDisplayName ?? row.authorUserEmail ?? "Anonymous",
            kind: "individual",
            verificationTier: row.authorUserTier ?? "unverified",
          },
      title: row.title,
      description: row.description,
      category: row.category,
      requestedAmount: row.requestedAmount,
      raisedAmount: row.raisedAmount,
      status: row.status,
      milestones: [],
    };
  }

  // Adds each post's steps, with how much each has raised.
  private async withMilestones(list: PublicPost[]): Promise<PublicPost[]> {
    if (list.length === 0) return list;
    const steps = await db
      .select()
      .from(milestones)
      .where(inArray(milestones.postId, list.map((p) => p.id)))
      .orderBy(asc(milestones.postId), asc(milestones.seq));
    const escrow = await payoutTotalsByMilestone(steps.map((m) => m.id));
    const rupees = (paise = 0) => (paise / 100).toFixed(2);

    return list.map((post) => {
      const own = steps.filter((m) => m.postId === post.id);
      const raised = milestoneRaised(post.raisedAmount, own);
      return {
        ...post,
        milestones: own.map((m, i) => ({
          id: m.id,
          seq: m.seq,
          title: m.title,
          amount: m.amount,
          raised: raised[i],
          held: rupees(escrow.get(m.id)?.held),
          released: rupees(escrow.get(m.id)?.released),
          status: m.status,
          reviewNote: m.reviewNote,
        })),
      };
    });
  }

  private baseSelect() {
    return db
      .select({
        id: posts.id,
        authorUserId: posts.authorUserId,
        authorOrganizationId: posts.authorOrganizationId,
        title: posts.title,
        description: posts.description,
        category: posts.category,
        requestedAmount: posts.requestedAmount,
        raisedAmount: posts.raisedAmount,
        status: posts.status,
        authorUserDisplayName: users.displayName,
        authorUserEmail: users.email,
        authorUserTier: users.verificationTier,
        authorOrgName: organizations.name,
        authorOrgTier: organizations.verificationTier,
      })
      .from(posts)
      .leftJoin(users, eq(posts.authorUserId, users.id))
      .leftJoin(organizations, eq(posts.authorOrganizationId, organizations.id));
  }

  async listActive(): Promise<PublicPost[]> {
    // Bug fix (see docs/ARCHITECTURE.md): this method is named listActive
    // but previously had no WHERE clause at all — every post showed
    // regardless of status, including flagged ones.
    const rows = await this.baseSelect().where(inArray(posts.status, VISIBLE_STATUSES));
    return this.withMilestones(rows.map((row) => this.toPublicPost(row)));
  }

  async listByUser(userId: number): Promise<PublicPost[]> {
    const rows = await this.baseSelect().where(
      and(eq(posts.authorUserId, userId), inArray(posts.status, VISIBLE_STATUSES))
    );
    return this.withMilestones(rows.map((row) => this.toPublicPost(row)));
  }

  async listByOrganization(organizationId: number): Promise<PublicPost[]> {
    const rows = await this.baseSelect().where(
      and(eq(posts.authorOrganizationId, organizationId), inArray(posts.status, VISIBLE_STATUSES))
    );
    return this.withMilestones(rows.map((row) => this.toPublicPost(row)));
  }
}
