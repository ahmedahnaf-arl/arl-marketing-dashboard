import { NextResponse } from "next/server";
import {
  countSuperAdmins,
  createUser,
  deleteUser,
  findUserById,
  getCurrentFullUser,
  listPublicUsers,
  setUserRole,
  setUserStatus,
  type UserRole,
  type UserStatus,
} from "@/lib/auth";

export const runtime = "nodejs";

// Middleware guarantees a valid session; these handlers additionally require the
// caller to be a super admin, since user management is an admin-only surface.
async function requireSuperAdmin() {
  const me = await getCurrentFullUser();
  if (me?.role !== "super_admin") return null;
  return me;
}

const FORBIDDEN = NextResponse.json(
  { error: "শুধু super admin এই কাজ করতে পারে।" },
  { status: 403 },
);

export async function GET() {
  if (!(await requireSuperAdmin())) return FORBIDDEN;
  return NextResponse.json({ users: await listPublicUsers() });
}

export async function POST(request: Request) {
  if (!(await requireSuperAdmin())) return FORBIDDEN;

  const { username, password, email } = (await request
    .json()
    .catch(() => ({}))) as {
    username?: string;
    password?: string;
    email?: string;
  };
  if (!username || !password) {
    return NextResponse.json(
      { error: "Username আর password দুটোই দিন।" },
      { status: 400 },
    );
  }

  // Admin-created accounts are approved immediately.
  const result = await createUser(username, password, {
    email,
    status: "approved",
    role: "user",
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json({ user: result.user });
}

/** Approve / reject / suspend, or change a user's role. */
export async function PATCH(request: Request) {
  const me = await requireSuperAdmin();
  if (!me) return FORBIDDEN;

  const { id, status, role } = (await request.json().catch(() => ({}))) as {
    id?: string;
    status?: UserStatus;
    role?: UserRole;
  };
  if (!id) {
    return NextResponse.json({ error: "Which user? id দিন।" }, { status: 400 });
  }
  const target = await findUserById(id);
  if (!target) {
    return NextResponse.json({ error: "User পাওয়া যায়নি।" }, { status: 404 });
  }

  if (status) {
    if (!["pending", "approved", "rejected"].includes(status)) {
      return NextResponse.json({ error: "ভুল status।" }, { status: 400 });
    }
    if (id === me.id && status !== "approved") {
      return NextResponse.json(
        { error: "নিজের account নিজে block করতে পারবেন না।" },
        { status: 400 },
      );
    }
    await setUserStatus(id, status);
  }

  if (role) {
    if (!["super_admin", "user"].includes(role)) {
      return NextResponse.json({ error: "ভুল role।" }, { status: 400 });
    }
    // Never leave the system without a super admin.
    if (
      target.role === "super_admin" &&
      role !== "super_admin" &&
      (await countSuperAdmins()) <= 1
    ) {
      return NextResponse.json(
        { error: "শেষ super admin — role নামানো যাবে না।" },
        { status: 400 },
      );
    }
    await setUserRole(id, role);
  }

  return NextResponse.json({ user: await findUserById(id) });
}

export async function DELETE(request: Request) {
  const me = await requireSuperAdmin();
  if (!me) return FORBIDDEN;

  const { id } = (await request.json().catch(() => ({}))) as { id?: string };
  if (!id) {
    return NextResponse.json({ error: "Which user? id দিন।" }, { status: 400 });
  }

  // Lockout guards: not yourself, not the last account, not the last super admin.
  if (me.id === id) {
    return NextResponse.json(
      { error: "নিজের account এখান থেকে মুছতে পারবেন না।" },
      { status: 400 },
    );
  }
  const users = await listPublicUsers();
  if (users.length <= 1) {
    return NextResponse.json(
      { error: "শেষ user — মুছলে কেউ আর login করতে পারবে না।" },
      { status: 400 },
    );
  }
  const target = await findUserById(id);
  if (
    target?.role === "super_admin" &&
    (await countSuperAdmins()) <= 1
  ) {
    return NextResponse.json(
      { error: "শেষ super admin — মুছা যাবে না।" },
      { status: 400 },
    );
  }

  const ok = await deleteUser(id);
  if (!ok) {
    return NextResponse.json({ error: "User পাওয়া যায়নি।" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
