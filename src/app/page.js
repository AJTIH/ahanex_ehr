import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";

// Landing: signed-in users go to the module picker, everyone else to the login page.
export default async function Home() {
  redirect((await getCurrentUser()) ? "/modules" : "/login");
}
