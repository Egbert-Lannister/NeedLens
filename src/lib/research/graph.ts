import { Annotation, END, START, StateGraph } from "@langchain/langgraph";

export const RESEARCH_NODES = [
  "planning", "clarification", "plan_edit", "plan_confirmation", "executing",
  "analyzing", "evaluating", "replanning", "reporting", "conclusion_confirmation", "artifacts",
  "pause", "resume", "cancel",
] as const;
export type ResearchNode = typeof RESEARCH_NODES[number];
const GraphState = Annotation.Root({
  node: Annotation<ResearchNode>(),
  // Only identifiers/control data enter graph state. Evidence and credentials remain in Prisma/services.
  runId: Annotation<string>(),
  executed: Annotation<boolean>(),
});

/**
 * One graph invocation = one foreground HTTP operation. Every node yields at END.
 * The *committed* Prisma Run stage, tasks and approval snapshot are the durable
 * checkpoint loaded for the next invocation. No independent LangGraph checkpointer
 * is configured: it could advance ahead of a rolled-back SQLite transaction.
 * Node replay is safe only through controller leases + fenced/idempotent writes,
 * not because LangGraph promises exactly-once external I/O (it does not).
 */
export function createResearchGraph(handlers: Partial<Record<ResearchNode, () => Promise<unknown>>>) {
  const builder = new StateGraph(GraphState);
  for (const node of RESEARCH_NODES) {
    builder.addNode(node, async () => {
      const handler = handlers[node];
      if (!handler) throw new Error(`No authorized handler for research node ${node}`);
      await handler();
      return { executed: true };
    });
  }
  // StateGraph's builder type cannot accumulate a literal union from a loop.
  const graph = builder as unknown as StateGraph<typeof GraphState.spec, typeof GraphState.State, typeof GraphState.Update, ResearchNode | typeof START>;
  graph.addConditionalEdges(START, state => state.node, Object.fromEntries(RESEARCH_NODES.map(node => [node, node])) as Record<ResearchNode, ResearchNode>);
  for (const node of RESEARCH_NODES) graph.addEdge(node, END);
  return graph.compile();
}

export async function invokeResearchNode(runId: string, node: ResearchNode, handlers: Partial<Record<ResearchNode, () => Promise<unknown>>>) {
  return createResearchGraph(handlers).invoke({ runId, node, executed: false }, {
    // No autonomous graph loop, background scheduler, or external tracing service.
    recursionLimit: 4, callbacks: [], tags: ["need2code-research"],
  });
}

export async function researchGraphCommand<T>(runId: string, node: ResearchNode, operation: () => Promise<T>): Promise<T> {
  let result: T | undefined;
  await invokeResearchNode(runId, node, { [node]: async () => { result = await operation(); } });
  return result as T;
}
