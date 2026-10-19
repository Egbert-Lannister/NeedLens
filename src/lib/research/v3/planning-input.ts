import type { PlanResearchInput } from "../planner";

/** Capability observation time belongs to the UI/audit, not to the model's
 * semantic task identity. Project ORM metadata is likewise not research input.
 * Use this exact object for both the persisted identity and model request. */
export function stablePlanningModelInput(input:PlanResearchInput):PlanResearchInput{
  const project=input.project;
  return {...input,project:{title:project.title,ideaDescription:project.ideaDescription,
    targetUsers:project.targetUsers,problemStatement:project.problemStatement,keyQuestions:project.keyQuestions},
    sourceStatuses:input.sourceStatuses?.map(status=>{
      const {checkedAt,...capabilities}=status;void checkedAt;return capabilities;
    }).sort((a,b)=>a.sourceId.localeCompare(b.sourceId)),
  };
}
