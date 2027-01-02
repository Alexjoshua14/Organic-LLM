"use client";

import type { Profile } from "@/lib/schemas/profiles";
import type { ProfileTree, ProfileTreeSource } from "@/lib/schemas/profileTree";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@heroui/button";

import { DEFAULT_PROFILE_LAYOUT, type ProfileBlockId } from "./profile-block-types";
import { PROFILE_BLOCK_REGISTRY } from "./profile-block-registry";

import { subscribeMemoryChange } from "@/components/memory/memory-change";
import { getTailoredDisplayName } from "@/config/tailored-profiles";
import {
  buildTailoredTree,
  getEmptyProfileTree,
  isTailoredTree,
  type ProfileTreeVariant,
} from "@/config/profile-trees";
import { ProfileTreeSchema } from "@/lib/schemas/profileTree";

type ProfileViewProps = {
  profile: Profile | null;
  /** Clerk email, used for tailored profile when profile.email isn't set yet */
  email?: string | null;
  /** Clerk full name, used when profile.display_name isn't set */
  displayName?: string | null;
};

export function ProfileView(props: ProfileViewProps) {
  const [version, setVersion] = useState(0);

  // A newly mounted view cannot receive a late generation or save result from a prior owner.
  useEffect(() => subscribeMemoryChange(() => setVersion((value) => value + 1)), []);

  return <ProfileSnapshot key={`${props.profile?.clerk_user_id ?? ""}:${version}`} {...props} />;
}

function ProfileSnapshot({ profile, email, displayName }: ProfileViewProps) {
  const [previous, setPrevious] = useState(false);
  const [inspect, setInspect] = useState(false);
  const [tree, setTree] = useState<ProfileTree | null>(null);
  /** A generated profile that failed the quality review: shown as a preview, never saved. */
  const [draftTree, setDraftTree] = useState<ProfileTree | null>(null);
  const [treeSource, setTreeSource] = useState<ProfileTreeSource | null>(null);
  const [treeLoading, setTreeLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [savingTree, setSavingTree] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resolvedEmail = profile?.email ?? email ?? null;
  const tailoredName = useMemo(() => getTailoredDisplayName(resolvedEmail), [resolvedEmail]);
  const tailoredSeedTree = useMemo(
    () => (isTailoredTree(resolvedEmail) ? buildTailoredTree() : null),
    [resolvedEmail]
  );
  const emptyTree = useMemo(() => getEmptyProfileTree(), []);
  const renderedTree = draftTree ?? tree ?? (previous ? null : tailoredSeedTree) ?? emptyTree;
  const treeVariant: ProfileTreeVariant = draftTree
    ? "generated"
    : tree
      ? treeSource === "tailored-seed"
        ? "tailored"
        : "generated"
      : !previous && tailoredSeedTree
        ? "tailored"
        : "empty";

  useEffect(() => {
    let mounted = true;

    async function loadProfileTree() {
      setTreeLoading(true);
      setError(null);

      try {
        const res = await fetch(inspect ? "/api/profile/tree?view=saved" : "/api/profile/tree", {
          cache: "no-store",
        });
        const payload = await res.json().catch(() => ({}));

        if (!res.ok) {
          throw new Error(payload.error ?? "Failed to load profile tree");
        }

        const persisted = payload.data as {
          tree?: unknown;
          source?: ProfileTreeSource | null;
        } | null;

        if (!mounted) return;

        setPrevious(payload.previous === true);
        setTree(persisted?.tree ? ProfileTreeSchema.parse(persisted.tree) : null);
        setTreeSource(persisted?.source ?? null);
      } catch (e) {
        if (!mounted) return;
        setError(e instanceof Error ? e.message : "Failed to load profile tree");
      } finally {
        if (mounted) setTreeLoading(false);
      }
    }

    loadProfileTree();

    return () => {
      mounted = false;
    };
  }, [inspect]);

  const saveTailoredSeed = useCallback(async () => {
    if (!tailoredSeedTree) return;

    setSavingTree(true);
    setError(null);

    try {
      const res = await fetch("/api/profile/tree", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tree: tailoredSeedTree }),
      });
      const payload = await res.json().catch(() => ({}));

      if (!res.ok) {
        throw new Error(payload.error ?? "Failed to save profile");
      }

      setTree(ProfileTreeSchema.parse(payload.data));
      setTreeSource("tailored-seed");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setSavingTree(false);
    }
  }, [tailoredSeedTree]);

  const generateProfileTree = useCallback(async () => {
    setGenerating(true);
    setError(null);
    setDraftTree(null);

    try {
      const res = await fetch("/api/profile/summary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName: profile?.display_name ?? displayName ?? "User",
          email: resolvedEmail ?? "",
        }),
      });
      const payload = await res.json().catch(() => ({}));

      if (!res.ok) {
        throw new Error(payload.error ?? "Failed to generate profile");
      }

      const generated = ProfileTreeSchema.parse(payload.data);

      if (payload.revisionStatus === "draft") {
        setDraftTree(generated);
      } else {
        setPrevious(false);
        setTree(generated);
        setTreeSource(payload.warnings?.length ? "partial-generated" : "llm-generated");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setGenerating(false);
    }
  }, [displayName, profile?.display_name, resolvedEmail]);

  const patchTreeFields = useCallback(
    async (fields: { headline?: string; signature?: string }) => {
      if (!tree) return;

      const previousTree = tree;
      const optimisticTree = ProfileTreeSchema.parse({ ...tree, ...fields });

      setTree(optimisticTree);
      setSavingTree(true);
      setError(null);

      try {
        const res = await fetch("/api/profile/tree", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(fields),
        });
        const payload = await res.json().catch(() => ({}));

        if (!res.ok) {
          throw new Error(payload.error ?? "Failed to update profile");
        }

        setTree(ProfileTreeSchema.parse(payload.data));
        setTreeSource("user-edited");
      } catch (e) {
        setTree(previousTree);
        setError(e instanceof Error ? e.message : "Failed to update profile");
        throw e;
      } finally {
        setSavingTree(false);
      }
    },
    [tree]
  );

  if (treeLoading) {
    return <div className="h-64 rounded-2xl bg-muted/40 animate-pulse" />;
  }

  const blockProps = {
    profile,
    summary: null,
    tree: renderedTree,
    treeVariant,
    email: profile?.email ?? email ?? null,
    displayName: tailoredName || displayName || null,
    canEditTree: Boolean(tree) && !previous,
    isSavingTree: savingTree,
    onTreeFieldPatch: patchTreeFields,
  };
  const layout = DEFAULT_PROFILE_LAYOUT;

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-14">
      {previous && !draftTree && (
        <div className="flex flex-col items-start gap-2 rounded-xl border border-border p-4">
          <p className="text-sm font-medium">Earlier profile</p>
          <p className="text-sm text-muted-foreground">
            This saved profile may include details you changed or removed. It’s excluded from
            replies. Viewing it won’t restore any memories.
          </p>
          <Button
            isDisabled={generating}
            size="sm"
            variant="bordered"
            onPress={() => {
              setTree(null);
              setInspect(!inspect);
            }}
          >
            {inspect ? "Hide earlier profile" : "View earlier profile"}
          </Button>
        </div>
      )}
      {(!previous || tree || draftTree) && (
        <div className="flex flex-col gap-10">
          {layout.map((blockId: ProfileBlockId) => {
            const Block = PROFILE_BLOCK_REGISTRY[blockId];

            if (!Block) return null;

            return <Block key={blockId} {...blockProps} />;
          })}
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      <div className="flex flex-col gap-2">
        <p className="text-xs text-muted-foreground">
          {draftTree
            ? "This is a draft. It didn't pass the quality review, so it isn't saved to your account. Regenerate to try again."
            : previous
              ? "Generate a new profile from your current memories when saved memory is on."
              : tree
                ? "Profile content is saved to your account and available across devices."
                : tailoredSeedTree
                  ? "Tailored starter profile. Save it to your account, then edit headline and signature."
                  : "Generate a profile tree to save it to your account across devices."}
        </p>
        <div className="flex flex-wrap gap-2">
          {tailoredSeedTree && !tree && !previous && (
            <Button
              isDisabled={savingTree}
              isLoading={savingTree}
              size="sm"
              variant="bordered"
              onPress={saveTailoredSeed}
            >
              Save tailored profile
            </Button>
          )}
          <Button
            isDisabled={generating || savingTree}
            isLoading={generating}
            size="sm"
            variant="bordered"
            onPress={generateProfileTree}
          >
            {tree || draftTree || previous ? "Regenerate profile tree" : "Generate profile tree"}
          </Button>
        </div>
      </div>
    </div>
  );
}
