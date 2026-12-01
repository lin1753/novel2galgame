import path from "node:path";
import fs from "node:fs";

export interface PendingProposalRecord {
  candidateId: string;
  candidateName: string;
  targetCharacterId: string;
  targetCanonicalName: string;
  similarityScore: number;
  matchedBy: string;
  sourceChapterId: string;
  createdAt: string;
  lastSeenChapterId?: string;
}

export const pairKey = (candidateId: string, targetId: string) => `${candidateId}→${targetId}`;

export class PendingProposalStore {
  private readonly dir: string;
  private readonly pendingFile: string;
  private readonly decisionsFile: string;

  constructor(dataDir: string, private readonly projectId: string) {
    this.dir = path.join(dataDir, "projects", projectId, "pending");
    fs.mkdirSync(this.dir, { recursive: true });
    this.pendingFile = path.join(this.dir, "pending.json");
    this.decisionsFile = path.join(this.dir, "decisions.json");
  }

  private readPending(): Record<string, PendingProposalRecord> {
    try {
      return JSON.parse(fs.readFileSync(this.pendingFile, "utf-8"));
    } catch {
      return {};
    }
  }

  private writePending(map: Record<string, PendingProposalRecord>): void {
    fs.writeFileSync(this.pendingFile, JSON.stringify(map, null, 2), "utf-8");
  }

  isPairRejected(candidateId: string, targetId: string): boolean {
    const d = this.readDecisions()[pairKey(candidateId, targetId)];
    return d?.decision === "reject" || d?.decision === "merge";
  }

  isPairDecided(candidateId: string, targetId: string): boolean {
    return !!this.readDecisions()[pairKey(candidateId, targetId)];
  }

  save(chapterId: string, proposals: PendingProposalRecord[]): number {
    if (proposals.length === 0) return 0;
    const map = this.readPending();
    let added = 0;
    for (const p of proposals) {
      const key = pairKey(p.candidateId, p.targetCharacterId);
      const existing = map[key];
      if (existing) {
        existing.lastSeenChapterId = chapterId;
        continue;
      }
      if (this.isPairRejected(p.candidateId, p.targetCharacterId)) continue;
      map[key] = { ...p, lastSeenChapterId: chapterId };
      added++;
    }
    if (added > 0 || proposals.some((p) => this.readPending()[pairKey(p.candidateId, p.targetCharacterId)])) {
      this.writePending(map);
    }
    return added;
  }

  listAll(filter?: { chapterId?: string }): PendingProposalRecord[] {
    const map = this.readPending();
    return Object.values(map).filter((p) => {
      if (filter?.chapterId && p.sourceChapterId !== filter.chapterId && p.lastSeenChapterId !== filter.chapterId) return false;
      return true;
    });
  }

  listFor(chapterId: string): PendingProposalRecord[] {
    return this.listAll({ chapterId });
  }

  private readDecisions(): Record<string, { decision: "merge" | "reject"; decidedAt: string }> {
    try {
      return JSON.parse(fs.readFileSync(this.decisionsFile, "utf-8"));
    } catch {
      return {};
    }
  }

  resolve(candidateId: string, targetId: string, decision: "merge" | "reject"): boolean {
    const key = pairKey(candidateId, targetId);
    const map = this.readPending();
    if (!map[key] && this.readDecisions()[key]) return true;
    if (!map[key]) return false;

    const decisions = this.readDecisions();
    decisions[key] = { decision, decidedAt: new Date().toISOString() };
    fs.writeFileSync(this.decisionsFile, JSON.stringify(decisions, null, 2), "utf-8");

    delete map[key];
    this.writePending(map);
    return true;
  }
}
