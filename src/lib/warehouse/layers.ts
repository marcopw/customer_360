/**
 * The warehouse is one DuckDB file with a schema per layer, the way a dbt project
 * on Snowflake or Databricks would lay it out. Role schemas hold the only views that
 * analysts and marketers can query; masking is applied inside those views.
 */
import type { Role } from "../ontology/types";

export interface LayerInfo {
  schema: string;
  label: string;
  description: string;
  audience: string;
}

export const LAYERS: LayerInfo[] = [
  { schema: "raw", label: "Raw", description: "Source extracts exactly as delivered, defects included. Types are what DuckDB inferred, not what the contract promised.", audience: "Data stewards" },
  { schema: "staging", label: "Staging", description: "Rows that passed the contract checks, standardised into one identity record shape, plus the quarantine with the reason for every rejected row.", audience: "Data stewards" },
  { schema: "core", label: "Core", description: "Resolved entities: candidate match pairs with their scores, record-to-profile lineage, golden profiles and orders linked to the profile.", audience: "Data stewards" },
  { schema: "marts", label: "Marts", description: "Business-ready tables and views that the app, the agent and the audience builder read.", audience: "Data stewards" },
  { schema: "answer_key", label: "Answer key", description: "The synthetic ground truth: which real person produced each record. Used only to score matching, never by the matcher.", audience: "Data stewards" },
  { schema: "analyst", label: "Analyst views", description: "Masked views over the marts. Names, emails, phones, postcodes and ages are masked by the mask_pii policy.", audience: "Analysts" },
  { schema: "marketer", label: "Marketer views", description: "The analyst views plus an email audience view that only contains customers with provable consent.", audience: "Marketers" },
  { schema: "steward", label: "Steward views", description: "The same views without masking, for data stewards.", audience: "Data stewards" },
];

/** Schemas each role may read in the SQL console. Catalogue schemas are always readable. */
export const ROLE_SCHEMAS: Record<Role, string[]> = {
  analyst: ["analyst"],
  marketer: ["marketer"],
  steward: ["steward", "marts", "core", "staging", "raw", "answer_key"],
};

export const CATALOG_SCHEMAS = ["information_schema", "pg_catalog"];

/** Table functions that cannot read data outside the role's schemas. */
export const ALLOWED_TABLE_FUNCTIONS = ["range", "generate_series", "unnest", "duckdb_tables", "duckdb_columns", "duckdb_views", "duckdb_schemas", "duckdb_constraints"];

export const toSnake = (k: string) => k.replace(/([A-Z])/g, "_$1").replace(/([a-z])(\d)/g, "$1_$2").toLowerCase();
export const toCamel = (k: string) => k.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

export interface CatalogTable {
  schema: string;
  name: string;
  kind: "table" | "view";
  rows: number | null;
  comment: string | null;
  columns: { name: string; type: string; nullable: boolean; comment: string | null }[];
}
