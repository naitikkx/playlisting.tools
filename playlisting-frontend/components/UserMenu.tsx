/**
 * UserMenu — avatar button in the header with the account name and "Log out".
 */

"use client";

import { useEffect, useState } from "react";
import { LogOut, User } from "lucide-react";
import Menu from "@/components/ui/Menu";
import { useToast } from "@/components/ui/Toast";
import { createClient } from "@/utils/supabase/client";

interface Account {
  name: string | null;
  avatarUrl: string | null;
}

export default function UserMenu() {
  const { toast } = useToast();
  const [account, setAccount] = useState<Account | null>(null);

  // Display only, so the locally stored session is enough (no request).
  useEffect(() => {
    let cancelled = false;
    createClient()
      .auth.getSession()
      .then(({ data }) => {
        const user = data.session?.user;
        if (cancelled || !user) return;
        setAccount({
          name: user.user_metadata.full_name ?? user.email ?? null,
          avatarUrl: user.user_metadata.avatar_url ?? null,
        });
      })
      .catch(() => {}); // the generic icon is a fine fallback
    return () => {
      cancelled = true;
    };
  }, []);

  async function logOut() {
    const { error } = await createClient().auth.signOut();
    if (error) {
      toast({
        title: "Couldn't log out",
        description: error.message,
        tone: "danger",
      });
      return;
    }
    // Full page load, so no data from this account stays in memory.
    window.location.assign("/login");
  }

  return (
    <Menu
      label="Account menu"
      triggerClassName="flex h-7 w-7 items-center justify-center overflow-hidden rounded-full bg-raised text-muted transition-colors hover:bg-raised-hover hover:text-foreground cursor-pointer"
      trigger={
        account?.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={account.avatarUrl}
            alt=""
            className="h-full w-full object-cover"
          />
        ) : (
          <User className="w-3.5 h-3.5" />
        )
      }
      header={
        account?.name && (
          <>
            <p className="text-[11px] text-muted">Signed in as</p>
            <p className="truncate text-xs font-medium">{account.name}</p>
          </>
        )
      }
      items={[{ id: "log-out", label: "Log out", icon: LogOut, onSelect: logOut }]}
    />
  );
}
