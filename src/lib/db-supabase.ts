import bcrypt from "bcryptjs";
import { createEmptyState, createSeedState, normalizeStoreState } from "./seed";
import { encodeStateForPersist } from "./persist-state";
import { mergeToolLists, toolsFromProjects } from "./tools-state";
import { planLimitError } from "./plans";
import { getSupabaseAdmin } from "./supabase-admin";
import { selectAllForCompany, selectAllMatching } from "./supabase-page";
import { tokenLookup } from "./token-lookup";
import { verifyPlaySubscription } from "./play-server";
import { uid } from "./id";
import { pickBuildrSsoCompany, shouldPersistBuildrLink } from "./buildr-sso-identity";
import {
  PLATFORM_OWNER_COMPANY_ID,
  PLATFORM_OWNER_COMPANY_NAME,
  isPlatformOwner,
  seededOwnersToProvision,
} from "./platform";
import { companyListQuery, inviteJoinError, pickLoginCompany } from "./tenants";
import type {
  AccessCode,
  Account,
  AccountWorkspace,
  CompanyList,
  InventoryItem,
  Location,
  Material,
  MemberRole,
  PlanId,
  PlatformCompany,
  Project,
  PurchaseOrder,
  StoreState,
  TeamMember,
  Tool,
  Transaction,
} from "./types";

type UserRow = {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  created_at?: string;
};

type CompanyRow = {
  id: string;
  name: string;
  slug: string;
  plan: PlanId;
  plan_status: "trialing" | "active" | "past_due";
  logo_url: string;
  primary_color: string;
  accent_color: string;
  buildr_linked: boolean;
  buildr_company_id: string;
  supplier_web_search?: boolean;
  allow_broad_web_search?: boolean;
  play_product_id?: string | null;
  play_purchase_token?: string | null;
  play_expires_at?: string | null;
  play_last_checked_at?: string | null;
};

type SessionRow = {
  id: string;
  user_id: string;
  company_id: string;
  expires_at: string;
};

function slugify(name: string) {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "company";
  return `${base}-${uid("co").slice(-6)}`;
}

function throwIfError(error: { message: string } | null, action: string) {
  if (error) throw new Error(`${action}: ${error.message}`);
}

export async function getCompanyState(companyId: string): Promise<StoreState> {
  const supabase = getSupabaseAdmin();
  const [companyRes, locations, materials, inventory, transactions, purchaseOrders, lines, accessCodes, projects, tools] =
    await Promise.all([
      supabase.from("stockr_companies").select("*").eq("id", companyId).maybeSingle(),
      selectAllForCompany<Location>(supabase, "stockr_locations", companyId),
      selectAllForCompany<Material>(supabase, "stockr_materials", companyId),
      selectAllForCompany<InventoryItem>(supabase, "stockr_inventory", companyId),
      selectAllForCompany<Transaction>(supabase, "stockr_transactions", companyId),
      selectAllForCompany<PurchaseOrder>(supabase, "stockr_purchase_orders", companyId),
      selectAllForCompany<{
        purchase_order_id: string;
        material_id: string;
        expected_quantity: number;
        received_quantity: number;
        unit_cost: number | null;
      }>(supabase, "stockr_purchase_order_lines", companyId),
      selectAllForCompany<AccessCode>(supabase, "stockr_access_codes", companyId),
      selectAllForCompany<Project>(supabase, "stockr_projects", companyId),
      selectAllForCompany<Tool>(supabase, "stockr_tools", companyId),
    ]);

  throwIfError(companyRes.error, "Load company workspace");

  const company = companyRes.data as CompanyRow | null;
  if (!company) return createEmptyState("New company");

  const linesByPo = new Map<string, PurchaseOrder["lines"]>();
  for (const line of lines) {
    const rows = linesByPo.get(line.purchase_order_id) || [];
    rows.push({
      material_id: line.material_id,
      expected_quantity: Number(line.expected_quantity),
      received_quantity: Number(line.received_quantity),
      unit_cost: line.unit_cost == null ? undefined : Number(line.unit_cost),
    });
    linesByPo.set(line.purchase_order_id, rows);
  }

  const purchaseOrdersMapped: PurchaseOrder[] = purchaseOrders.map((row) => ({
    id: row.id,
    po_number: row.po_number,
    supplier: row.supplier,
    expected_delivery: row.expected_delivery || undefined,
    status: row.status,
    created_at: row.created_at,
    lines: linesByPo.get(row.id) || [],
  }));

  return normalizeStoreState({
    settings: {
      company_name: company.name,
      logo_url: company.logo_url,
      primary_color: company.primary_color,
      accent_color: company.accent_color,
      buildr_linked: company.buildr_linked,
      buildr_company_id: company.buildr_company_id,
      supplier_web_search: company.supplier_web_search !== false,
      allow_broad_web_search: company.allow_broad_web_search !== false,
    },
    locations,
    materials: materials.map((row) => ({
      ...row,
      unit_cost: row.unit_cost == null ? null : Number(row.unit_cost),
      reorder_point: row.reorder_point == null ? null : Number(row.reorder_point),
      min_stock_level: row.min_stock_level == null ? null : Number(row.min_stock_level),
      aliases: Array.isArray(row.aliases) ? row.aliases : [],
    })),
    inventory: inventory.map((row) => ({
      id: row.id,
      material_id: row.material_id,
      location_id: row.location_id,
      quantity: Number(row.quantity),
    })),
    transactions: transactions.map((row) => ({
      ...row,
      quantity: Number(row.quantity),
    })),
    purchaseOrders: purchaseOrdersMapped,
    accessCodes,
    projects,
    tools: mergeToolLists(tools, toolsFromProjects(projects, [])),
    stockRules: [],
  });
}

async function saveTools(companyId: string, tools: Tool[]) {
  const supabase = getSupabaseAdmin();
  const del = await supabase.from("stockr_tools").delete().eq("company_id", companyId);
  if (del.error) return;
  if (!tools.length) return;
  const insert = await supabase.from("stockr_tools").insert(
    tools.map((tool) => ({
      id: tool.id,
      company_id: companyId,
      name: tool.name,
      description: tool.description || "",
      category: tool.category || "",
      barcode: tool.barcode || "",
      assigned_location_id: tool.assigned_location_id || "",
      assigned_to: tool.assigned_to || "",
      status: tool.status,
      tool_number: tool.tool_number || "",
      condition: tool.condition || "good",
    })),
  );
  if (insert.error && /tool_number|condition|column/i.test(insert.error.message)) {
    const fallback = await supabase.from("stockr_tools").insert(
      tools.map((tool) => ({
        id: tool.id,
        company_id: companyId,
        name: tool.name,
        description: tool.description || "",
        category: tool.category || "",
        barcode: tool.barcode || "",
        assigned_location_id: tool.assigned_location_id || "",
        assigned_to: tool.assigned_to || "",
        status: tool.status,
      })),
    );
    if (fallback.error) throwIfError(fallback.error, "Save tools");
    return;
  }
  if (insert.error) throwIfError(insert.error, "Save tools");
}

export async function setCompanyState(companyId: string, state: StoreState) {
  const supabase = getSupabaseAdmin();
  const next = encodeStateForPersist(normalizeStoreState(state));
  const { error } = await supabase.rpc("stockr_replace_company_state", {
    p_company_id: companyId,
    p_state: next,
  });
  throwIfError(error, "Save company workspace");
  await saveTools(companyId, normalizeStoreState(state).tools);
}

export async function getUserByEmail(email: string) {
  const { data, error } = await getSupabaseAdmin()
    .from("stockr_users")
    .select("*")
    .eq("email", email.toLowerCase())
    .maybeSingle();
  throwIfError(error, "Look up user");
  return (data as UserRow | null) || undefined;
}

export async function getUserById(id: string) {
  const { data, error } = await getSupabaseAdmin().from("stockr_users").select("*").eq("id", id).maybeSingle();
  throwIfError(error, "Look up user");
  return (data as UserRow | null) || undefined;
}

export async function getCompany(id: string) {
  const { data, error } = await getSupabaseAdmin().from("stockr_companies").select("*").eq("id", id).maybeSingle();
  throwIfError(error, "Look up company");
  return (data as CompanyRow | null) || undefined;
}

async function listMembersFallback(companyId: string): Promise<TeamMember[]> {
  const supabase = getSupabaseAdmin();
  const memberships = await selectAllMatching<{ user_id: string; role: MemberRole }>(
    (from, to) =>
      supabase.from("stockr_memberships").select("user_id, role").eq("company_id", companyId).range(from, to),
    "members",
  );
  const ids = memberships.map((row) => row.user_id);
  if (ids.length === 0) return [];
  const { data, error } = await supabase.from("stockr_users").select("id, email, name").in("id", ids);
  throwIfError(error, "Load member users");
  const byId = new Map((data || []).map((user) => [String(user.id), user]));
  return memberships.flatMap((row) => {
    const user = byId.get(row.user_id);
    if (!user) return [];
    return [{ id: String(user.id), email: String(user.email), name: String(user.name), role: row.role }];
  });
}

export async function listMembers(companyId: string): Promise<TeamMember[]> {
  try {
    const rows = await selectAllMatching<{
      role: MemberRole;
      stockr_users: { id: string; email: string; name: string } | { id: string; email: string; name: string }[] | null;
    }>(
      (from, to) =>
        getSupabaseAdmin()
          .from("stockr_memberships")
          .select("role, stockr_users ( id, email, name )")
          .eq("company_id", companyId)
          .range(from, to),
      "members",
    );
    return rows.flatMap((row) => {
      const user = Array.isArray(row.stockr_users) ? row.stockr_users[0] : row.stockr_users;
      if (!user) return [];
      return [{ id: user.id, email: user.email, name: user.name, role: row.role }];
    });
  } catch (error) {
    console.error("listMembers embed failed", error);
    try {
      return await listMembersFallback(companyId);
    } catch (fallbackError) {
      console.error("listMembers fallback failed", fallbackError);
      return [];
    }
  }
}

async function membershipCount(companyId: string) {
  const { count, error } = await getSupabaseAdmin()
    .from("stockr_memberships")
    .select("id", { count: "exact", head: true })
    .eq("company_id", companyId);
  throwIfError(error, "Count members");
  return count || 0;
}

export async function listUserCompanies(userId: string): Promise<AccountWorkspace[]> {
  const supabase = getSupabaseAdmin();
  const { data: memberships, error } = await supabase
    .from("stockr_memberships")
    .select("role, company_id")
    .eq("user_id", userId);
  throwIfError(error, "List workspaces");
  const ids = (memberships || []).map((row) => row.company_id as string);
  if (ids.length === 0) return [];
  const { data: companies, error: companyError } = await supabase
    .from("stockr_companies")
    .select("id, name, slug")
    .in("id", ids);
  throwIfError(companyError, "List workspace companies");
  const byId = new Map((companies || []).map((row) => [row.id as string, row]));
  return (memberships || []).flatMap((row) => {
    const company = byId.get(row.company_id as string);
    if (!company) return [];
    return [
      {
        id: company.id as string,
        name: company.name as string,
        slug: company.slug as string,
        role: row.role as MemberRole,
      },
    ];
  });
}

export async function getAccount(
  userId: string,
  companyId: string,
  options?: { members?: boolean },
): Promise<Account | null> {
  const supabase = getSupabaseAdmin();
  const [user, company, membershipRes] = await Promise.all([
    getUserById(userId),
    getCompany(companyId),
    supabase
      .from("stockr_memberships")
      .select("role")
      .eq("user_id", userId)
      .eq("company_id", companyId)
      .maybeSingle(),
  ]);
  throwIfError(membershipRes.error, "Look up membership");
  if (!user || !company || !membershipRes.data) return null;
  const live = await expirePlayPlan(company);
  return {
    user: { id: user.id, email: user.email, name: user.name },
    company: {
      id: live.id,
      name: live.name,
      slug: live.slug,
      plan: live.plan,
      planStatus: live.plan_status,
    },
    role: membershipRes.data.role as MemberRole,
    members: options?.members === false ? [] : await listMembers(companyId),
    workspaces: await listUserCompanies(userId).catch((error) => {
      console.error("listUserCompanies", error);
      return [];
    }),
    dataBackend: "supabase",
    platformOwner: isPlatformOwner(user.email),
  };
}

export async function createSession(userId: string, companyId: string) {
  const id = uid("ses");
  const expiresAt = new Date(Date.now() + 30 * 86400000).toISOString();
  const { error } = await getSupabaseAdmin().from("stockr_sessions").insert({
    id,
    user_id: userId,
    company_id: companyId,
    expires_at: expiresAt,
  });
  throwIfError(error, "Create session");
  return { id, expiresAt };
}

export async function getSession(id: string) {
  const { data, error } = await getSupabaseAdmin().from("stockr_sessions").select("*").eq("id", id).maybeSingle();
  throwIfError(error, "Look up session");
  const row = data as SessionRow | null;
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await deleteSession(id);
    return null;
  }
  return row;
}

export async function deleteSession(id: string) {
  const { error } = await getSupabaseAdmin().from("stockr_sessions").delete().eq("id", id);
  throwIfError(error, "Delete session");
}

async function resolveInviteCompany(inviteCode: string) {
  const { data: invite, error } = await getSupabaseAdmin()
    .from("stockr_access_codes")
    .select("company_id, expires_at, is_active")
    .ilike("code", inviteCode.trim())
    .eq("is_active", true)
    .maybeSingle();
  throwIfError(error, "Look up invite");
  if (!invite || (invite.expires_at && new Date(invite.expires_at) <= new Date())) {
    return { error: "Invite code is invalid or expired." };
  }
  const company = await getCompany(invite.company_id);
  if (!company) return { error: "Invite code is invalid or expired." };
  return { company };
}

export async function joinCompanyByInvite(userId: string, inviteCode: string) {
  const supabase = getSupabaseAdmin();
  const resolved = await resolveInviteCompany(inviteCode);
  if ("error" in resolved) return resolved;
  const company = resolved.company;
  const alreadyMember = Boolean(
    (
      await supabase
        .from("stockr_memberships")
        .select("role")
        .eq("user_id", userId)
        .eq("company_id", company.id)
        .maybeSingle()
    ).data,
  );
  const seatError = alreadyMember ? null : planLimitError(company.plan, {}, "seat", await membershipCount(company.id));
  if (seatError) return { error: seatError };
  if (!alreadyMember) {
    const memberInsert = await supabase.from("stockr_memberships").insert({
      user_id: userId,
      company_id: company.id,
      role: "member",
    });
    throwIfError(memberInsert.error, "Join company");
  }
  return { companyId: company.id };
}

export async function createCompanyWithOwner(input: {
  email: string;
  name: string;
  password: string;
  companyName: string;
  inviteCode?: string;
}) {
  const supabase = getSupabaseAdmin();
  const email = input.email.trim().toLowerCase();
  const existing = await getUserByEmail(email);
  if (existing && !input.inviteCode) return { error: "An account with that email already exists." };

  if (input.inviteCode) {
    if (existing) {
      const joinError = inviteJoinError({
        existingUser: true,
        passwordMatches: bcrypt.compareSync(input.password, existing.password_hash),
        alreadyMember: false,
        seatError: null,
      });
      if (joinError) return { error: joinError };
      const joined = await joinCompanyByInvite(existing.id, input.inviteCode);
      if (!("companyId" in joined)) return joined;
      return { userId: existing.id, companyId: joined.companyId };
    }

    const resolved = await resolveInviteCompany(input.inviteCode);
    if ("error" in resolved) return resolved;
    const seatError = planLimitError(resolved.company.plan, {}, "seat", await membershipCount(resolved.company.id));
    if (seatError) return { error: seatError };
    const userId = uid("usr");
    const userInsert = await supabase.from("stockr_users").insert({
      id: userId,
      email,
      name: input.name.trim() || email.split("@")[0],
      password_hash: bcrypt.hashSync(input.password, 10),
    });
    throwIfError(userInsert.error, "Create user");
    const joined = await joinCompanyByInvite(userId, input.inviteCode);
    if (!("companyId" in joined)) return joined;
    return { userId, companyId: joined.companyId };
  }

  const userId = uid("usr");
  const companyId = uid("co");
  const companyName = input.companyName.trim() || "My company";
  const userInsert = await supabase.from("stockr_users").insert({
    id: userId,
    email,
    name: input.name.trim() || email.split("@")[0],
    password_hash: bcrypt.hashSync(input.password, 10),
  });
  throwIfError(userInsert.error, "Create user");
  const companyInsert = await supabase.from("stockr_companies").insert({
    id: companyId,
    name: companyName,
    slug: slugify(input.companyName),
    plan: "starter",
    plan_status: "trialing",
  });
  throwIfError(companyInsert.error, "Create company");
  const memberInsert = await supabase.from("stockr_memberships").insert({
    user_id: userId,
    company_id: companyId,
    role: "owner",
  });
  throwIfError(memberInsert.error, "Create membership");
  await setCompanyState(companyId, createEmptyState(companyName));
  return { userId, companyId };
}

export async function verifyPassword(email: string, password: string) {
  const user = await getUserByEmail(email);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) return null;
  const supabase = getSupabaseAdmin();
  const [{ data, error }, last] = await Promise.all([
    supabase.from("stockr_memberships").select("company_id").eq("user_id", user.id),
    supabase
      .from("stockr_sessions")
      .select("company_id")
      .eq("user_id", user.id)
      .order("expires_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  throwIfError(error, "Look up membership");
  if (last.error) {
    console.error("Stockr could not read the last workspace session.", last.error.message);
  }
  const companyIds = (data || []).map((row) => row.company_id as string);
  if (companyIds.length === 0) return null;
  return {
    userId: user.id,
    companyId: pickLoginCompany({
      companyIds,
      lastCompanyId: last.data?.company_id as string | undefined,
      preferredCompanyId: isPlatformOwner(user.email) ? PLATFORM_OWNER_COMPANY_ID : "",
    }),
  };
}

function mapPlatformCompany(
  company: { id: string; name: string; slug: string; plan: PlanId; plan_status: PlatformCompany["planStatus"] },
  memberCount: number,
): PlatformCompany {
  return {
    id: company.id,
    name: company.name,
    slug: company.slug,
    plan: company.plan,
    planStatus: company.plan_status,
    memberCount,
  };
}

export async function getPlatformCompany(id: string): Promise<PlatformCompany | null> {
  const company = await getCompany(id);
  if (!company) return null;
  return mapPlatformCompany(company, await membershipCount(company.id));
}

export async function listCompanies(opts?: { q?: string; limit?: number; offset?: number }): Promise<CompanyList> {
  const { q, limit, offset } = companyListQuery(opts || {});
  const supabase = getSupabaseAdmin();
  let query = supabase
    .from("stockr_companies")
    .select("id, name, slug, plan, plan_status", { count: "exact" })
    .order("name");
  if (q) query = query.or(`name.ilike.%${q}%,slug.ilike.%${q}%`);
  const { data, error, count } = await query.range(offset, offset + limit - 1);
  throwIfError(error, "List companies");
  const companies = data || [];
  const counts = await Promise.all(companies.map((company) => membershipCount(company.id as string)));
  return {
    rows: companies.map((company, index) =>
      mapPlatformCompany(
        {
          id: company.id as string,
          name: company.name as string,
          slug: company.slug as string,
          plan: company.plan as PlanId,
          plan_status: company.plan_status as PlatformCompany["planStatus"],
        },
        counts[index],
      ),
    ),
    total: count || 0,
  };
}

export async function ensureCompanyMembership(userId: string, companyId: string, role: MemberRole) {
  const { data, error } = await getSupabaseAdmin()
    .from("stockr_memberships")
    .select("role")
    .eq("user_id", userId)
    .eq("company_id", companyId)
    .maybeSingle();
  throwIfError(error, "Look up membership");
  if (data) return;
  const insert = await getSupabaseAdmin().from("stockr_memberships").insert({
    user_id: userId,
    company_id: companyId,
    role,
  });
  throwIfError(insert.error, "Grant membership");
}


export async function resolveBuildrSsoIdentity(email: string, buildrCompanyId: string) {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  const normalizedBuildrCompanyId = String(buildrCompanyId || "").trim();
  if (!normalizedEmail || !normalizedBuildrCompanyId) return null;

  const supabase = getSupabaseAdmin();
  const { data: user, error: userError } = await supabase
    .from("stockr_users")
    .select("id, email")
    .eq("email", normalizedEmail)
    .maybeSingle();
  throwIfError(userError, "Resolve Buildr SSO user");
  if (!user) return null;

  const { data: memberships, error: membershipError } = await supabase
    .from("stockr_memberships")
    .select("role, company_id")
    .eq("user_id", user.id);
  throwIfError(membershipError, "Resolve Buildr SSO memberships");
  if (!memberships?.length) return null;

  const companyIds = memberships.map((row) => row.company_id as string);
  const [{ data: companies, error: companyError }, last] = await Promise.all([
    supabase.from("stockr_companies").select("id, buildr_linked, buildr_company_id").in("id", companyIds),
    supabase
      .from("stockr_sessions")
      .select("company_id")
      .eq("user_id", user.id)
      .order("expires_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  throwIfError(companyError, "Resolve Buildr SSO companies");
  if (last.error) {
    console.error("Stockr could not read the last workspace session for Buildr SSO.", last.error.message);
  }

  const companyById = new Map(
    (companies || []).map((row) => [row.id as string, row]),
  );
  const candidates = memberships.map((row) => {
    const company = companyById.get(row.company_id as string);
    return {
      companyId: row.company_id as string,
      role: row.role as string,
      buildrLinked: company?.buildr_linked === true,
      buildrCompanyId: (company?.buildr_company_id as string | null) || "",
    };
  });
  const picked = pickBuildrSsoCompany(
    candidates,
    normalizedBuildrCompanyId,
    (last.data?.company_id as string | undefined) || "",
  );
  if (!picked) return null;

  if (shouldPersistBuildrLink(picked, normalizedBuildrCompanyId, candidates)) {
    const current = companyById.get(picked.companyId);
    if (
      current?.buildr_linked !== true ||
      String(current?.buildr_company_id || "").trim() !== normalizedBuildrCompanyId
    ) {
      const { error: linkError } = await supabase
        .from("stockr_companies")
        .update({
          buildr_linked: true,
          buildr_company_id: normalizedBuildrCompanyId,
        })
        .eq("id", picked.companyId);
      throwIfError(linkError, "Persist Buildr SSO company link");
    }
  }

  return {
    userId: user.id as string,
    companyId: picked.companyId,
    role: picked.role as MemberRole,
  };
}


export type BuildrSsoBootstrapInput = {
  email: string;
  name?: string;
  buildrCompanyId: string;
  companyName?: string;
  passwordHash?: string;
  role?: string;
};

function mapBuildrRole(role: string | undefined): MemberRole {
  const value = String(role || "").trim().toLowerCase();
  if (value === "owner") return "owner";
  if (value === "admin") return "admin";
  return "member";
}

/**
 * Auto-provision or link a Stockr workspace for a verified Buildr SSO user.
 * Uses the Buildr company ID as the Stockr company id when creating, and syncs
 * the Buildr password hash so the same login works in Stockr.
 */
export async function ensureBuildrSsoIdentity(input: BuildrSsoBootstrapInput) {
  const email = String(input.email || "").trim().toLowerCase();
  const buildrCompanyId = String(input.buildrCompanyId || "").trim();
  if (!email || !buildrCompanyId) return null;

  const existing = await resolveBuildrSsoIdentity(email, buildrCompanyId);
  const supabase = getSupabaseAdmin();
  const passwordHash = String(input.passwordHash || "").trim();
  const displayName = String(input.name || "").trim() || email.split("@")[0];
  const memberRole = mapBuildrRole(input.role);

  if (existing) {
    if (passwordHash) {
      const { error } = await supabase
        .from("stockr_users")
        .update({ password_hash: passwordHash, name: displayName })
        .eq("id", existing.userId);
      throwIfError(error, "Sync Buildr password into Stockr");
    }
    return existing;
  }

  let companyId = "";
  const byLink = await supabase
    .from("stockr_companies")
    .select("id")
    .eq("buildr_company_id", buildrCompanyId)
    .maybeSingle();
  throwIfError(byLink.error, "Look up Buildr-linked Stockr company");
  if (byLink.data?.id) {
    companyId = String(byLink.data.id);
  } else {
    const byId = await supabase
      .from("stockr_companies")
      .select("id")
      .eq("id", buildrCompanyId)
      .maybeSingle();
    throwIfError(byId.error, "Look up Stockr company by Buildr id");
    if (byId.data?.id) {
      companyId = String(byId.data.id);
    }
  }

  if (!companyId) {
    companyId = buildrCompanyId;
    const companyName = String(input.companyName || "").trim() || "Buildr company";
    const companyInsert = await supabase.from("stockr_companies").insert({
      id: companyId,
      name: companyName,
      slug: slugify(companyName),
      plan: "starter",
      plan_status: "active",
      buildr_linked: true,
      buildr_company_id: buildrCompanyId,
    });
    throwIfError(companyInsert.error, "Create Stockr company from Buildr SSO");
    await setCompanyState(companyId, createEmptyState(companyName));
  } else {
    const { error: linkError } = await supabase
      .from("stockr_companies")
      .update({ buildr_linked: true, buildr_company_id: buildrCompanyId })
      .eq("id", companyId);
    throwIfError(linkError, "Link Stockr company to Buildr");
  }

  let user = await getUserByEmail(email);
  if (!user) {
    if (!passwordHash) return null;
    const userId = uid("usr");
    const userInsert = await supabase.from("stockr_users").insert({
      id: userId,
      email,
      name: displayName,
      password_hash: passwordHash,
    });
    throwIfError(userInsert.error, "Create Stockr user from Buildr SSO");
    user = { id: userId, email, name: displayName, password_hash: passwordHash };
  } else if (passwordHash) {
    const { error } = await supabase
      .from("stockr_users")
      .update({ password_hash: passwordHash, name: displayName })
      .eq("id", user.id);
    throwIfError(error, "Sync Buildr password into Stockr");
  }

  if (!user) return null;
  await ensureCompanyMembership(user.id, companyId, memberRole);
  return { userId: user.id, companyId, role: memberRole };
}

export async function setPlayPurchase(
  companyId: string,
  input: { productId: string; purchaseToken: string; expiresAt?: string | null },
) {
  const { error } = await getSupabaseAdmin()
    .from("stockr_companies")
    .update({
      play_product_id: input.productId,
      play_purchase_token: input.purchaseToken,
      play_expires_at: input.expiresAt || null,
      play_last_checked_at: new Date().toISOString(),
    })
    .eq("id", companyId);
  if (error && (/stockr_play_purchase_token_unique_idx/i.test(error.message) || (error as { code?: string }).code === "23505")) {
    throw new Error("This Google Play purchase is already linked to another Stockr company. Each subscription can belong to one company workspace.");
  }
  throwIfError(error, "Save Play purchase");
}

async function downgradeExpiredPlayPlan(company: CompanyRow) {
  await setCompanyPlan(company.id, "starter");
  const { error } = await getSupabaseAdmin()
    .from("stockr_companies")
    .update({
      play_product_id: null,
      play_purchase_token: null,
      play_expires_at: null,
      play_last_checked_at: null,
    })
    .eq("id", company.id);
  throwIfError(error, "Clear expired Google Play purchase");
  return {
    ...company,
    plan: "starter" as PlanId,
    plan_status: "active" as const,
    play_product_id: null,
    play_purchase_token: null,
    play_expires_at: null,
    play_last_checked_at: null,
  };
}

async function expirePlayPlan(company: CompanyRow) {
  if (!company.play_purchase_token || !company.play_expires_at) return company;

  const now = Date.now();
  const expiry = new Date(company.play_expires_at).getTime();
  if (!Number.isFinite(expiry)) return downgradeExpiredPlayPlan(company);
  if (expiry > now) return company;

  const graceExpired = now > expiry + 72 * 60 * 60 * 1000;
  const lastChecked = company.play_last_checked_at
    ? new Date(company.play_last_checked_at).getTime()
    : 0;
  const recentlyChecked = Number.isFinite(lastChecked) && now - lastChecked < 15 * 60 * 1000;

  if (recentlyChecked) {
    if (graceExpired) return downgradeExpiredPlayPlan(company);
    return { ...company, plan_status: "past_due" as const };
  }

  try {
    const verified = await verifyPlaySubscription(
      company.play_purchase_token,
      String(company.play_product_id || ""),
    );
    if (verified.ok && !verified.unverified && verified.expiresAt) {
      const { error } = await getSupabaseAdmin()
        .from("stockr_companies")
        .update({
          play_expires_at: verified.expiresAt,
          play_last_checked_at: new Date().toISOString(),
          plan_status: "active",
        })
        .eq("id", company.id);
      throwIfError(error, "Refresh Google Play subscription expiry");
      return {
        ...company,
        play_expires_at: verified.expiresAt,
        play_last_checked_at: new Date().toISOString(),
        plan_status: "active" as const,
      };
    }
    if (!verified.ok) return downgradeExpiredPlayPlan(company);
  } catch (error) {
    console.error("Google Play renewal verification failed", error);
    const checkedAt = new Date().toISOString();
    if (graceExpired) return downgradeExpiredPlayPlan(company);
    const { error: updateError } = await getSupabaseAdmin()
      .from("stockr_companies")
      .update({ play_last_checked_at: checkedAt, plan_status: "past_due" })
      .eq("id", company.id);
    throwIfError(updateError, "Record Google Play renewal verification");
    return { ...company, play_last_checked_at: checkedAt, plan_status: "past_due" as const };
  }

  return company;
}

export async function setCompanyPlan(companyId: string, plan: PlanId, status: "trialing" | "active" | "past_due" = "active") {
  const { error } = await getSupabaseAdmin()
    .from("stockr_companies")
    .update({ plan, plan_status: status })
    .eq("id", companyId);
  throwIfError(error, "Update plan");
}

export async function getCompanyBilling(companyId: string) {
  const { data, error } = await getSupabaseAdmin()
    .from("stockr_companies")
    .select("stripe_customer_id, stripe_subscription_id, play_product_id, play_purchase_token, play_expires_at")
    .eq("id", companyId)
    .maybeSingle();
  throwIfError(error, "Load company billing");
  return {
    stripeCustomerId: data?.stripe_customer_id ? String(data.stripe_customer_id) : null,
    stripeSubscriptionId: data?.stripe_subscription_id ? String(data.stripe_subscription_id) : null,
    playProductId: data?.play_product_id ? String(data.play_product_id) : null,
    playPurchaseToken: data?.play_purchase_token ? String(data.play_purchase_token) : null,
    playExpiresAt: data?.play_expires_at ? String(data.play_expires_at) : null,
  };
}

export async function setStripeSubscription(
  companyId: string,
  input: { customerId: string; subscriptionId: string; plan: PlanId; status: "trialing" | "active" | "past_due" },
) {
  const { error } = await getSupabaseAdmin()
    .from("stockr_companies")
    .update({
      stripe_customer_id: input.customerId,
      stripe_subscription_id: input.subscriptionId,
      plan: input.plan,
      plan_status: input.status,
    })
    .eq("id", companyId);
  throwIfError(error, "Save Stripe subscription");
}

export async function clearStripeSubscription(companyId: string, subscriptionId: string) {
  const { error } = await getSupabaseAdmin()
    .from("stockr_companies")
    .update({
      stripe_subscription_id: null,
      plan: "starter",
      plan_status: "past_due",
    })
    .eq("id", companyId)
    .eq("stripe_subscription_id", subscriptionId);
  throwIfError(error, "Clear Stripe subscription");
}

export async function findCompanyByPlayPurchaseToken(purchaseToken: string) {
  const { data, error } = await getSupabaseAdmin()
    .from("stockr_companies")
    .select("id, play_product_id, plan")
    .eq("play_purchase_token", purchaseToken)
    .maybeSingle();
  throwIfError(error, "Find Google Play purchase owner");
  if (!data) return null;
  return {
    companyId: String(data.id),
    productId: String(data.play_product_id || ""),
    plan: data.plan as PlanId,
  };
}

export async function clearPlayPurchase(companyId: string, purchaseToken: string) {
  const { error } = await getSupabaseAdmin()
    .from("stockr_companies")
    .update({
      play_product_id: null,
      play_purchase_token: null,
      play_expires_at: null,
      play_last_checked_at: null,
      plan: "starter",
      plan_status: "past_due",
    })
    .eq("id", companyId)
    .eq("play_purchase_token", purchaseToken);
  throwIfError(error, "Clear Google Play purchase");
}

export async function updateCompanyName(companyId: string, name: string) {
  const { error } = await getSupabaseAdmin().from("stockr_companies").update({ name }).eq("id", companyId);
  throwIfError(error, "Rename company");
}

export async function setUserPassword(userId: string, password: string) {
  const { error } = await getSupabaseAdmin()
    .from("stockr_users")
    .update({ password_hash: bcrypt.hashSync(password, 12) })
    .eq("id", userId);
  throwIfError(error, "Update password");
}

export async function createPasswordReset(email: string) {
  const user = await getUserByEmail(email);
  if (!user) return null;
  const token = uid("rst");
  const tokenHash = bcrypt.hashSync(token, 8);
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const supabase = getSupabaseAdmin();
  const removePrevious = await supabase.from("stockr_password_resets").delete().eq("user_id", user.id);
  throwIfError(removePrevious.error, "Replace password reset token");
  const insert = await supabase.from("stockr_password_resets").insert({
    id: uid("pr"),
    user_id: user.id,
    token_hash: tokenHash,
    token_lookup: tokenLookup(token),
    expires_at: expiresAt,
  });
  throwIfError(insert.error, "Create password reset token");
  return { token, email: user.email, stored: true as const };
}

export async function consumePasswordReset(token: string, password: string) {
  const supabase = getSupabaseAdmin();
  const passwordHash = bcrypt.hashSync(password, 12);
  const { data, error } = await supabase.rpc("stockr_consume_password_reset", {
    p_token_lookup: tokenLookup(token),
    p_password_hash: passwordHash,
  });
  if (error) {
    if (/stockr_consume_password_reset|does not exist|schema cache/i.test(error.message)) {
      throw new Error(
        "Password reset security migration is required. The reset was not applied; ask an administrator to upgrade the Stockr database.",
      );
    }
    throwIfError(error, "Consume password reset");
  }
  if (data !== true) return { error: "That reset link is invalid or expired." };
  return { ok: true as const };
}

export async function deleteCompanyWorkspace(companyId: string, actorUserId: string) {
  const supabase = getSupabaseAdmin();
  const tables = [
    "stockr_cycle_count_lines",
    "stockr_cycle_count_sessions",
    "stockr_material_request_lines",
    "stockr_material_requests",
    "stockr_inventory_reservations",
    "stockr_storage_bins",
    "stockr_storage_zones",
    "stockr_purchase_order_lines",
    "stockr_purchase_orders",
    "stockr_transactions",
    "stockr_inventory",
    "stockr_tools",
    "stockr_projects",
    "stockr_access_codes",
    "stockr_materials",
    "stockr_locations",
    "stockr_sessions",
    "stockr_memberships",
  ];
  for (const table of tables) {
    await supabase.from(table).delete().eq("company_id", companyId);
  }
  await supabase.from("stockr_companies").delete().eq("id", companyId);
  const { data: leftover } = await supabase.from("stockr_memberships").select("company_id").eq("user_id", actorUserId);
  if (!leftover?.length) {
    await supabase.from("stockr_sessions").delete().eq("user_id", actorUserId);
    await supabase.from("stockr_users").delete().eq("id", actorUserId);
  }
}

export async function seedDemoTenant() {
  const { demoWorkspaceEnabled } = await import("./production");
  if (!demoWorkspaceEnabled()) return;
  if (await getUserByEmail("demo@stockr.app")) return;
  const supabase = getSupabaseAdmin();
  const now = new Date().toISOString();
  const userInsert = await supabase.from("stockr_users").insert({
    id: "usr_demo",
    email: "demo@stockr.app",
    name: "Marcus Frey",
    password_hash: bcrypt.hashSync("demo1234", 10),
    created_at: now,
  });
  throwIfError(userInsert.error, "Seed demo user");
  const companyInsert = await supabase.from("stockr_companies").insert({
    id: "co_summit",
    name: "Summit Electric",
    slug: "summit-electric",
    plan: "fleet",
    plan_status: "active",
    created_at: now,
  });
  throwIfError(companyInsert.error, "Seed demo company");
  const memberInsert = await supabase.from("stockr_memberships").insert({
    user_id: "usr_demo",
    company_id: "co_summit",
    role: "owner",
  });
  throwIfError(memberInsert.error, "Seed demo membership");
  await setCompanyState("co_summit", createSeedState());
}

export async function ensurePlatformOwner() {
  const supabase = getSupabaseAdmin();
  const now = new Date().toISOString();

  let company = await getCompany(PLATFORM_OWNER_COMPANY_ID);
  if (!company) {
    const insert = await supabase.from("stockr_companies").insert({
      id: PLATFORM_OWNER_COMPANY_ID,
      name: PLATFORM_OWNER_COMPANY_NAME,
      slug: "currentflow-consulting",
      plan: "fleet",
      plan_status: "active",
      created_at: now,
    });
    throwIfError(insert.error, "Create CurrentFlow company");
    await setCompanyState(PLATFORM_OWNER_COMPANY_ID, createEmptyState(PLATFORM_OWNER_COMPANY_NAME));
    company = await getCompany(PLATFORM_OWNER_COMPANY_ID);
  }
  if (!company) throw new Error("Create CurrentFlow company: company missing after insert");

  for (const owner of seededOwnersToProvision()) {
    let user = await getUserByEmail(owner.email);
    if (!user) {
      const insert = await supabase.from("stockr_users").insert({
        id: owner.userId,
        email: owner.email,
        name: owner.name,
        password_hash: bcrypt.hashSync(owner.resolvedPassword, 10),
        created_at: now,
      });
      throwIfError(insert.error, `Create platform owner ${owner.email}`);
      user = await getUserByEmail(owner.email);
    } else if (owner.resetPassword) {
      const update = await supabase
        .from("stockr_users")
        .update({ password_hash: bcrypt.hashSync(owner.resolvedPassword, 10) })
        .eq("id", user.id);
      throwIfError(update.error, `Reset platform owner password ${owner.email}`);
    }
    if (!user) throw new Error(`Create platform owner: ${owner.email} missing after insert`);
    await ensureCompanyMembership(user.id, company.id, "owner");
  }
}
