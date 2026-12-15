import type { DbExecutor } from "../db/client.js";
import type {
  ILedgerRepository,
  LedgerEntryInput,
} from "../interfaces/ledger-repository.js";

// Single Responsibility (spec section 8): append-only ledger writes/reads
// only. Deliberately does not know how to charge a payment or anchor to
// Polygon — see PaymentService and ChainAnchorService.
export class LedgerService {
  constructor(private readonly repo: ILedgerRepository) {}

  /** Appends an entry (a donation, decision or disbursement) to the chain. */
  async record(entry: LedgerEntryInput, tx?: DbExecutor) {
    return this.repo.append(entry, tx);
  }

  async getPublicHistory(postId: number) {
    return this.repo.getChainForPost(postId);
  }
}
