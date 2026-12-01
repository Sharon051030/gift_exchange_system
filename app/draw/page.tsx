import type { Metadata } from "next";
import { DrawExperience } from "@/components/ChristmasExperience";
import "./draw.css";

export const metadata: Metadata = {
  title: "交換禮物抽獎 | Christmas Mystery Gift",
};

export default async function DrawPage({
  searchParams,
}: {
  searchParams: Promise<{ pool?: string | string[] }>;
}) {
  const { pool } = await searchParams;
  return <DrawExperience initialPool={pool === "bad" ? "bad" : "good"} />;
}
