/** Expand the cited original before bringing it into view. */
export function showResearchStatement(id:string) {
  const target=document.getElementById(`research-statement-${id}`);
  if(!target)return false;
  target.querySelector("details")?.setAttribute("open","");
  target.focus({preventScroll:true});
  target.scrollIntoView({behavior:"smooth",block:"start"});
  return true;
}
