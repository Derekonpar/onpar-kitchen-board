import type { Metadata } from "next";
import { GuestOrderBoard } from "@/components/GuestOrderBoard";
import { onParDisplay, boardSans } from "./fonts";
import "./board.css";

export const metadata: Metadata = {
  title: "Kitchen Board | On Par Entertainment",
  description: "Live kitchen food queue for On Par Entertainment.",
};

export default function BoardPage() {
  return (
    <main className={`board-page ${onParDisplay.variable} ${boardSans.variable}`}>
      <GuestOrderBoard />
    </main>
  );
}
