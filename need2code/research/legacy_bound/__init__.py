"""Read-only implementations of the saved TypeScript v3 proof contracts.

These functions never upgrade policies, rewrite stored proofs, or authorize
network access. Execution must additionally verify the owning revision and its
current material grants.
"""
