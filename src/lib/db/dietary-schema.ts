import { integer, serial, text, timestamp } from "drizzle-orm/pg-core";
import { pgTable } from "drizzle-orm/pg-core";
import { admission } from "./schema";
import { appUser } from "./schema";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const DIET_TYPES = [
  "regular",
  "soft",
  "liquid",
  "clear_liquid",
  "npo",
  "diabetic",
  "low_sodium",
  "low_fat",
  "high_protein",
  "renal",
  "cardiac",
  "tube_feed",
  "other",
] as const;

export type DietType = (typeof DIET_TYPES)[number];

export const DIET_TYPE_LABEL: Record<DietType, string> = {
  regular: "Regular Diet",
  soft: "Soft Diet",
  liquid: "Liquid Diet",
  clear_liquid: "Clear Liquids Only",
  npo: "NPO (Nothing by Mouth)",
  diabetic: "Diabetic Diet",
  low_sodium: "Low Sodium",
  low_fat: "Low Fat",
  high_protein: "High Protein",
  renal: "Renal Diet",
  cardiac: "Cardiac Diet",
  tube_feed: "Tube Feed",
  other: "Other",
};

export const dietOrder = pgTable("diet_order", {
  id: serial("id").primaryKey(),
  admissionId: integer("admission_id").notNull().references(() => admission.id),
  dietType: text("diet_type", { enum: DIET_TYPES }).notNull(),
  notes: text("notes"),
  orderedBy: integer("ordered_by").notNull().references(() => appUser.id),
  orderedAt: ts("ordered_at").notNull(),
  status: text("status", { enum: ["active", "discontinued"] }).notNull().default("active"),
  discontinuedBy: integer("discontinued_by").references(() => appUser.id),
  discontinuedAt: ts("discontinued_at"),
  createdAt: ts("created_at").notNull(),
});

export type DietOrder = typeof dietOrder.$inferSelect;
