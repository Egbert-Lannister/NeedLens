import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-options";
import { HomeContent } from "@/components/home-content";

export default async function HomePage() {
  const session = await getServerSession(authOptions);
  return <HomeContent signedIn={!!session} />;
}
