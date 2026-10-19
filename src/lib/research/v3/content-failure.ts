import { ResearchModelError } from "../model";

/** Content rejection is not a transport failure or permission to sample again. */
export class ResearchContentError extends Error {
  constructor(public code:string){super("Generated content could not pass verification. The attempted response is preserved; an explicit new revision is required, not unchanged resume.");this.name="ResearchContentError";}
}
export const isStructuredContentFailure=(error:unknown)=>error instanceof ResearchModelError&&["INVALID_MODEL_OUTPUT","MODEL_OUTPUT_TRUNCATED","UNREPAIRABLE_MODEL_OUTPUT"].includes(error.code);
