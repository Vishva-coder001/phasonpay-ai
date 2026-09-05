// src/budgetTracker.ts
// Phase 5 — tracks remaining budget across a buyer agent run.

/**
 * Tracks budget for a single buyer agent run.
 * All amounts are in paise (integer), matching the spec's no-floating-point rule.
 */
export class BudgetTracker {
  private initialBudget: number;
  private remaining: number;

  constructor(initialBudgetPaise: number) {
    this.initialBudget = initialBudgetPaise;
    this.remaining = initialBudgetPaise;
  }

  /** Returns the initial budget in paise. */
  getInitial(): number {
    return this.initialBudget;
  }

  /** Returns the remaining budget in paise. */
  getRemaining(): number {
    return this.remaining;
  }

  /** Returns the total amount spent so far in paise. */
  getSpent(): number {
    return this.initialBudget - this.remaining;
  }

  /** Checks if the given amount (in paise) is affordable. */
  canAfford(amountPaise: number): boolean {
    return amountPaise <= this.remaining;
  }

  /**
   * Deducts the given amount from the remaining budget.
   * @throws Error if amount exceeds remaining budget.
   */
  deduct(amountPaise: number): void {
    if (amountPaise > this.remaining) {
      throw new Error(
        `Budget exceeded: cannot deduct ${amountPaise} paise from ${this.remaining} remaining`
      );
    }
    this.remaining -= amountPaise;
  }

  /** Returns a snapshot for logging. */
  snapshot(): { initial: number; remaining: number; spent: number } {
    return {
      initial: this.initialBudget,
      remaining: this.remaining,
      spent: this.getSpent(),
    };
  }
}
