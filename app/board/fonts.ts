import { Inter, Playfair_Display } from "next/font/google";

export const onParDisplay = Playfair_Display({
  subsets: ["latin"],
  weight: ["500", "600"],
  variable: "--font-on-par",
  display: "swap",
});

export const boardSans = Inter({
  subsets: ["latin"],
  weight: ["500", "600", "700", "800", "900"],
  variable: "--font-board",
  display: "swap",
});
