"use client";

import React, { useEffect, useState, useCallback } from "react";
import { roleLabel } from "@/lib/staffing/labels";
import { ALWAYS_ACTIVE_RULES } from "@/lib/engine/rules/always-active";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableActionsCell,
  TableActionsHead,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { fetchJson } from "@/lib/fetch-json";
import { ruleText } from "@/lib/engine/rules/rule-names";
import Link from "next/link";
import {
  BandEditCells,
  BandTierLabel,
  BandViewCells,
  useBandEditor,
  type CensusBand,
} from "@/components/census/band-editor";

interface Rule {
  id: string;
  name: string;
  ruleType: string;
  category: string;
  description: string | null;
  parameters: Record<string, unknown>;
  weight: number;
  isActive: boolean;
}

// ── Parameter configuration for hard rules ─────────────────────────────────
type NumberParam = {
  key: string;
  label: string;
  type: "number";
  default: number;
  unit: string;
  warnIf?: (v: number) => string | null;
};
type SelectParam = {
  key: string;
  label: string;
  type: "select";
  options: number[];
  default: number;
};
type ParamField = NumberParam | SelectParam;

const RULE_PARAMS: Record<string, ParamField[]> = {
  "rest-hours": [
    {
      key: "minRestHours",
      label: "Min rest between shifts",
      type: "number",
      default: 10,
      unit: "h",
      warnIf: (v) => (v < 8 ? "Below recommended 8h minimum" : null),
    },
  ],
  "max-consecutive": [
    {
      key: "maxConsecutiveDays",
      label: "Max consecutive days",
      type: "number",
      default: 5,
      unit: "days",
      warnIf: (v) => (v > 5 ? "Exceeds recommended 5-day maximum" : null),
    },
  ],
  "max-hours-60": [
    {
      key: "maxHours",
      label: "Max hours per 7-day window",
      type: "number",
      default: 60,
      unit: "h",
      warnIf: (v) =>
        v < 40
          ? "Below standard 40h/week — may cause gaps"
          : v > 72
            ? "Very high — verify state regulations"
            : null,
    },
  ],
  "icu-competency": [
    {
      key: "minLevel",
      label: "Min competency level",
      type: "select",
      options: [1, 2, 3, 4, 5],
      default: 2,
    },
  ],
  "level1-preceptor": [
    {
      key: "minPreceptorLevel",
      label: "Min preceptor level",
      type: "select",
      options: [3, 4, 5],
      default: 5,
    },
  ],
  "level2-supervision": [
    {
      key: "minSupervisorLevel",
      label: "Min supervisor level",
      type: "select",
      options: [3, 4, 5],
      default: 4,
    },
  ],
  "on-call-limits": [
    {
      key: "maxOnCallPerWeek",
      label: "Max on-call shifts per week",
      type: "number",
      default: 1,
      unit: "",
    },
    {
      key: "maxOnCallWeekendsPerMonth",
      label: "Max on-call weekends per month",
      type: "number",
      default: 1,
      unit: "",
    },
  ],
};

// No Overlapping Shifts and Unit Qualification are always active; hide the toggle
const LOCKED_RULES = ALWAYS_ACTIVE_RULES;

function paramSummary(
  evaluatorId: string,
  parameters: Record<string, unknown>,
): string {
  const fields = RULE_PARAMS[evaluatorId];
  if (!fields) return "";
  return fields
    .map((f) => {
      const value = (parameters[f.key] as number) ?? f.default;
      if (f.type === "select") return `Level ${value}+`;
      return `${value}${(f as NumberParam).unit}`;
    })
    .join(" · ");
}

/** Bands grouped by unit name (units in name order, bands in the order given). */
function bandsByUnit(bands: CensusBand[]): [string, CensusBand[]][] {
  const groups = new Map<string, CensusBand[]>();
  for (const b of bands) {
    const list = groups.get(b.unit) ?? [];
    list.push(b);
    groups.set(b.unit, list);
  }
  return [...groups.entries()].sort((x, y) => x[0].localeCompare(y[0]));
}

export default function RulesPage() {
  const [rules, setRules] = useState<Rule[]>([]);
  const [bands, setBands] = useState<CensusBand[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [ruleDraft, setRuleDraft] = useState<Record<string, unknown> | null>(
    null,
  );
  const [ruleSaving, setRuleSaving] = useState(false);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [rulesData, bandsData] = await Promise.all([
        fetchJson<Rule[]>("/api/rules"),
        fetchJson<CensusBand[]>("/api/census-bands"),
      ]);
      setRules(rulesData);
      setBands(bandsData);
    } catch {
      setLoadError(
        "Couldn't load rules. The server may be restarting — try again in a moment.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const bandEditor = useBandEditor(fetchData);

  async function toggleRule(id: string, isActive: boolean) {
    const rule = rules.find((r) => r.id === id);
    if (!rule) return;

    await fetch(`/api/rules/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...rule, isActive }),
    });
    fetchData();
  }

  async function updateWeight(id: string, weight: number) {
    const rule = rules.find((r) => r.id === id);
    if (!rule) return;

    await fetch(`/api/rules/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...rule, weight }),
    });
    fetchData();
  }

  function startEditRule(rule: Rule) {
    setEditingRuleId(rule.id);
    setRuleDraft({ ...rule.parameters });
  }

  function cancelEditRule() {
    setEditingRuleId(null);
    setRuleDraft(null);
  }

  async function saveRule() {
    if (!ruleDraft || !editingRuleId) return;
    const rule = rules.find((r) => r.id === editingRuleId);
    if (!rule) return;
    setRuleSaving(true);
    await fetch(`/api/rules/${editingRuleId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...rule, parameters: ruleDraft }),
    });
    setRuleSaving(false);
    setEditingRuleId(null);
    setRuleDraft(null);
    fetchData();
  }

  if (loading) {
    return <p className="text-muted-foreground">Loading...</p>;
  }

  if (loadError) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="text-sm text-destructive">{loadError}</p>
        <Button variant="outline" size="sm" onClick={fetchData}>
          Try again
        </Button>
      </div>
    );
  }

  const hardRules = rules.filter((r) => r.ruleType === "hard");
  const softRules = rules.filter((r) => r.ruleType === "soft");

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-bold">Rules Configuration</h1>
        <p className="mt-1 text-muted-foreground">
          {rules.filter((r) => r.isActive).length} of {rules.length} rules
          active
        </p>
      </div>

      <Tabs defaultValue="rules">
        <TabsList>
          <TabsTrigger value="rules">Scheduling Rules</TabsTrigger>
          <TabsTrigger value="census">Census Bands</TabsTrigger>
        </TabsList>

        <TabsContent value="rules" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Compliance Rules (must always be satisfied)</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-52">Rule</TableHead>
                    <TableHead className="w-24">Category</TableHead>
                    <TableHead>Description</TableHead>
                    <TableHead className="w-40">Parameters</TableHead>
                    <TableHead className="w-24">Status</TableHead>
                    <TableActionsHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {hardRules.map((r) => {
                    const evaluatorId = r.parameters.evaluator as string;
                    const paramFields = RULE_PARAMS[evaluatorId];
                    const isLocked = LOCKED_RULES.has(evaluatorId);
                    const isEditing = editingRuleId === r.id;
                    const summary = paramSummary(evaluatorId, r.parameters);

                    return (
                      <React.Fragment key={r.id}>
                        <TableRow>
                          <TableCell className="min-w-36 font-medium align-top pt-3 whitespace-normal">
                            {ruleText(r).name}
                          </TableCell>
                          <TableCell className="align-top pt-3">
                            <Badge variant="secondary">{r.category}</Badge>
                          </TableCell>
                          <TableCell className="min-w-52 text-sm text-muted-foreground align-top pt-3 break-words whitespace-normal">
                            {r.description}
                          </TableCell>
                          <TableCell className="align-top pt-3 whitespace-normal">
                            {summary ? (
                              <span className="text-sm font-mono text-primary">
                                {summary}
                              </span>
                            ) : (
                              <span className="text-xs text-muted-foreground">
                                —
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="align-top pt-3">
                            {isLocked ? (
                              <Badge variant="default">Always active</Badge>
                            ) : (
                              <Badge
                                variant={r.isActive ? "default" : "secondary"}
                              >
                                {r.isActive ? "Active" : "Disabled"}
                              </Badge>
                            )}
                          </TableCell>
                          <TableActionsCell className="align-top pt-2">
                            <div className="flex items-center gap-1">
                              {paramFields && !isEditing && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => startEditRule(r)}
                                  disabled={editingRuleId !== null}
                                >
                                  Edit
                                </Button>
                              )}
                              {!isLocked && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => toggleRule(r.id, !r.isActive)}
                                  disabled={isEditing}
                                >
                                  {r.isActive ? "Disable" : "Enable"}
                                </Button>
                              )}
                            </div>
                          </TableActionsCell>
                        </TableRow>

                        {isEditing && ruleDraft && paramFields && (
                          <TableRow className="bg-muted/30">
                            <TableCell colSpan={6} className="py-3 px-4">
                              <div className="flex flex-wrap items-end gap-6">
                                {paramFields.map((field) => {
                                  const currentVal =
                                    (ruleDraft[field.key] as number) ??
                                    field.default;
                                  const warning =
                                    field.type === "number" && field.warnIf
                                      ? field.warnIf(currentVal)
                                      : null;
                                  return (
                                    <div
                                      key={field.key}
                                      className="flex flex-col gap-1"
                                    >
                                      <label className="text-xs font-medium text-muted-foreground">
                                        {field.label}
                                      </label>
                                      {field.type === "select" ? (
                                        <select
                                          value={currentVal}
                                          onChange={(e) =>
                                            setRuleDraft((d) => ({
                                              ...d,
                                              [field.key]: Number(
                                                e.target.value,
                                              ),
                                            }))
                                          }
                                          className="h-8 rounded-md border border-input bg-background px-2 text-sm"
                                        >
                                          {field.options.map((opt) => (
                                            <option key={opt} value={opt}>
                                              Level {opt}
                                            </option>
                                          ))}
                                        </select>
                                      ) : (
                                        <div className="flex items-center gap-1">
                                          <Input
                                            type="number"
                                            min={0}
                                            value={currentVal}
                                            onChange={(e) =>
                                              setRuleDraft((d) => ({
                                                ...d,
                                                [field.key]: Number(
                                                  e.target.value,
                                                ),
                                              }))
                                            }
                                            className="h-8 w-20 text-sm"
                                          />
                                          {field.unit && (
                                            <span className="text-xs text-muted-foreground">
                                              {field.unit}
                                            </span>
                                          )}
                                        </div>
                                      )}
                                      {warning && (
                                        <p className="text-xs text-amber-600">
                                          {warning}
                                        </p>
                                      )}
                                    </div>
                                  );
                                })}
                                <div className="flex items-center gap-2 pb-0.5">
                                  <Button
                                    size="sm"
                                    onClick={saveRule}
                                    disabled={ruleSaving}
                                  >
                                    {ruleSaving ? "Saving…" : "Save"}
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={cancelEditRule}
                                  >
                                    Cancel
                                  </Button>
                                </div>
                              </div>
                            </TableCell>
                          </TableRow>
                        )}
                      </React.Fragment>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Fairness Rules (balanced with weights)</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Rule</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead>Description</TableHead>
                    <TableHead>Weight</TableHead>
                    <TableHead>Status</TableHead>
                    <TableActionsHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {softRules.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="min-w-36 font-medium whitespace-normal">
                        {ruleText(r).name}
                      </TableCell>
                      <TableCell>
                        <Badge variant="secondary">{r.category}</Badge>
                      </TableCell>
                      <TableCell className="min-w-52 text-sm text-muted-foreground break-words whitespace-normal">
                        {ruleText(r).description}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <input
                            type="range"
                            min="0"
                            max="10"
                            step="0.5"
                            value={r.weight}
                            onChange={(e) =>
                              updateWeight(r.id, parseFloat(e.target.value))
                            }
                            className="w-20"
                          />
                          <span className="w-8 text-sm">{r.weight}</span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant={r.isActive ? "default" : "secondary"}>
                          {r.isActive ? "Active" : "Disabled"}
                        </Badge>
                      </TableCell>
                      <TableActionsCell>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => toggleRule(r.id, !r.isActive)}
                        >
                          {r.isActive ? "Disable" : "Enable"}
                        </Button>
                      </TableActionsCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="census">
          <Card>
            <CardHeader>
              <CardTitle>Census Bands</CardTitle>
            </CardHeader>
            <CardContent>
              {bandEditor.error && (
                <p role="alert" className="mb-2 text-sm text-destructive">
                  {bandEditor.error}
                </p>
              )}
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead rowSpan={2}>Band</TableHead>
                    <TableHead rowSpan={2}>Patient Range</TableHead>
                    <TableHead colSpan={3} className="text-center">
                      Day
                    </TableHead>
                    <TableHead colSpan={3} className="text-center">
                      Night
                      <span className="block text-xs font-normal text-muted-foreground">
                        (blank = same as day)
                      </span>
                    </TableHead>
                    <TableHead rowSpan={2} className="whitespace-normal">
                      Charge Nurses
                      <span className="block text-xs font-normal text-muted-foreground">
                        (in RN count)
                      </span>
                    </TableHead>
                    <TableHead rowSpan={2}>Ratio</TableHead>
                    <TableHead rowSpan={2}>Status</TableHead>
                    <TableActionsHead rowSpan={2} />
                  </TableRow>
                  <TableRow>
                    <TableHead>RNs</TableHead>
                    <TableHead>{roleLabel("LPN")}s</TableHead>
                    <TableHead>CNAs</TableHead>
                    <TableHead>RNs</TableHead>
                    <TableHead>{roleLabel("LPN")}s</TableHead>
                    <TableHead>CNAs</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {bandsByUnit(bands).map(([unitName, unitBands]) => (
                    <React.Fragment key={unitName}>
                      <TableRow className="bg-muted/40 hover:bg-muted/40">
                        <TableCell colSpan={12}>
                          <span className="flex items-center gap-4">
                            <span className="font-semibold">{unitName}</span>
                            <Link
                              href="/settings/units"
                              className="text-sm underline"
                            >
                              Edit on the Units page
                            </Link>
                          </span>
                        </TableCell>
                      </TableRow>
                      {unitBands.map((b) => {
                        const isEditing = bandEditor.editingId === b.id;
                        return (
                          <TableRow key={b.id}>
                            <TableCell className="font-medium whitespace-normal">
                              <BandTierLabel band={b} />
                            </TableCell>

                            {isEditing ? (
                              <>
                                <BandEditCells
                                  band={b}
                                  draft={bandEditor.draft}
                                  setDraft={bandEditor.setDraft}
                                  showExtras
                                />
                                <TableCell>
                                  <Badge
                                    variant={
                                      b.isActive ? "default" : "secondary"
                                    }
                                  >
                                    {b.isActive ? "Active" : "Disabled"}
                                  </Badge>
                                </TableCell>
                                <TableActionsCell>
                                  <div className="flex items-center gap-1">
                                    <Button
                                      size="sm"
                                      onClick={bandEditor.save}
                                      disabled={bandEditor.saving}
                                    >
                                      {bandEditor.saving ? "Saving…" : "Save"}
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={bandEditor.cancel}
                                    >
                                      Cancel
                                    </Button>
                                  </div>
                                </TableActionsCell>
                              </>
                            ) : (
                              <>
                                <BandViewCells band={b} />
                                <TableCell>{b.requiredChargeNurses}</TableCell>
                                <TableCell>
                                  <Badge variant="secondary">
                                    {b.patientToNurseRatio}
                                  </Badge>
                                </TableCell>
                                <TableCell>
                                  <Badge
                                    variant={
                                      b.isActive ? "default" : "secondary"
                                    }
                                  >
                                    {b.isActive ? "Active" : "Disabled"}
                                  </Badge>
                                </TableCell>
                                <TableActionsCell>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => bandEditor.start(b)}
                                    disabled={bandEditor.editingId !== null}
                                  >
                                    Edit
                                  </Button>
                                </TableActionsCell>
                              </>
                            )}
                          </TableRow>
                        );
                      })}
                    </React.Fragment>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
