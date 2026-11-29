import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/auth";
import RailwayManager from "./railway-manager";

export default async function RailwayPage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  return <RailwayManager />;
}
