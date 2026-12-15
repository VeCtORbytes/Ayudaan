import { DrizzleLedgerRepository } from "./db/repositories/ledger-repository.js";
import { LedgerService } from "./services/ledger-service.js";

// The one LedgerService the app writes through: donations, approvals,
// step openings and payouts all go into the same hash chain.
export const ledgerService = new LedgerService(new DrizzleLedgerRepository());
