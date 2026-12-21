"use client";

import Link from "next/link";
import "./inbox.css";
import { Avatar, Icon, ListingSummary, dayLabel } from "./inbox-elements";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { io, type Socket } from "socket.io-client";
import {
  type ChatAdminReports,
  type ChatConversation,
  type ChatDeleteMessageResult,
  type ChatMessage,
  type ChatOfferUpdateResult,
} from "@/lib/messaging-api";
import { hasAdminPermission } from "@/lib/admin-permissions";

type InboxWorkspaceProps = {
  accessToken: string;
  apiBaseUrl: string;
  currentUserId: string;
  currentUserRole: string;
  selectedConversationId?: string | null;
  selectedListingId?: string;
  selectedParticipantId?: string;
};

type InboxView = "active" | "archived";
type ComposerMode = "TEXT" | "OFFER" | "IMAGE";

type ChatBuckets = {
  active: ChatConversation[];
  archived: ChatConversation[];
};

type ReadEventPayload = {
  conversationId: string;
  userId: string;
  readAt: string;
  messageIds: string[];
};

const EMPTY_BUCKETS: ChatBuckets = {
  active: [],
  archived: [],
};
const deleteForEveryoneWindowMs = 15 * 60 * 1000;

function isStaffRole(role: string) {
  return hasAdminPermission(role, "SUPPORT_READ");
}

function sortConversations(conversations: ChatConversation[]) {
  return [...conversations].sort(
    (left, right) => new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime()
  );
}

function formatConversationTimestamp(value: string) {
  const date = new Date(value);
  const now = new Date();
  const sameDay = now.toDateString() === date.toDateString();

  return new Intl.DateTimeFormat(undefined, {
    month: sameDay ? undefined : "short",
    day: sameDay ? undefined : "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function formatMessageTimestamp(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

function canDeleteForEveryone(message: ChatMessage, currentUserId: string) {
  if (message.senderId !== currentUserId || message.deletedAt || message.type === "SYSTEM") {
    return false;
  }

  if (message.offerStatus && message.offerStatus !== "PENDING") return false;
  return Date.now() - new Date(message.createdAt).getTime() <= deleteForEveryoneWindowMs;
}

function messagePreview(message: ChatMessage | null, currentUserId: string) {
  if (!message) {
    return "No messages yet";
  }

  if (message.deletedAt) {
    return message.senderId === currentUserId
      ? "You deleted a message"
      : "This message was deleted";
  }

  switch (message.type) {
    case "TEXT":
      return message.body ?? "Text message";
    case "OFFER":
      return `Offer: ${message.offerCurrency ?? ""} ${message.offerAmount ?? ""}`.trim();
    case "IMAGE":
      return "Image shared";
    case "FILE":
      return "File shared";
    case "LISTING_CARD":
      return "Listing details shared";
    case "SYSTEM":
      return message.body ?? "Conversation update";
    default:
      return "New message";
  }
}

function normalizeApiError(error: unknown, fallback: string) {
  if (!(error instanceof Error) || !error.message) {
    return fallback;
  }

  const message = error.message.replace(/^Error:\s*/i, "").trim();
  return message || fallback;
}

function removeConversationFromBuckets(buckets: ChatBuckets, conversationId: string): ChatBuckets {
  return {
    active: buckets.active.filter((conversation) => conversation.id !== conversationId),
    archived: buckets.archived.filter((conversation) => conversation.id !== conversationId),
  };
}

function upsertConversation(buckets: ChatBuckets, conversation: ChatConversation): ChatBuckets {
  const sanitized = removeConversationFromBuckets(buckets, conversation.id);
  const key: InboxView = conversation.archivedAt ? "archived" : "active";

  return {
    ...sanitized,
    [key]: sortConversations([...sanitized[key], conversation]),
  };
}

function updateConversationById(
  buckets: ChatBuckets,
  conversationId: string,
  updater: (conversation: ChatConversation) => ChatConversation
) {
  let updated: ChatConversation | null = null;

  const nextBuckets: ChatBuckets = {
    active: buckets.active.map((conversation) => {
      if (conversation.id !== conversationId) {
        return conversation;
      }

      updated = updater(conversation);
      return updated;
    }),
    archived: buckets.archived.map((conversation) => {
      if (conversation.id !== conversationId) {
        return conversation;
      }

      updated = updater(conversation);
      return updated;
    }),
  };

  if (!updated) {
    return buckets;
  }

  return upsertConversation(removeConversationFromBuckets(nextBuckets, conversationId), updated);
}

async function prepareAttachment(file: File) {
  if (file.type === "application/pdf") {
    if (file.size > 524288) throw new Error("Choose a PDF up to 512 KB.");
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("Could not read the PDF."));
      reader.readAsDataURL(file);
    });
  }
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10485760)
    throw new Error("Choose a JPEG, PNG or WebP up to 10 MB.");
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1440 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not process this image.");
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.84, 0.68, 0.48, 0.32]) {
      const data = canvas.toDataURL("image/jpeg", quality);
      if (data.length <= 699070) return data;
    }
    throw new Error("Choose a smaller image.");
  } finally {
    bitmap.close();
  }
}

function getImagePayload(message: ChatMessage) {
  const payload = message.payload;

  if (!payload || typeof payload.url !== "string") {
    return null;
  }

  return {
    url: payload.url,
    alt: typeof payload.alt === "string" ? payload.alt : (message.body ?? "Shared image"),
  };
}

function getFilePayload(message: ChatMessage) {
  const payload = message.payload;

  if (!payload || typeof payload.url !== "string") {
    return null;
  }

  return {
    url: /^(https:\/\/|data:application\/pdf;base64,)/i.test(payload.url) ? payload.url : "",
    name: typeof payload.name === "string" ? payload.name : (message.body ?? "Download file"),
  };
}

export function InboxWorkspace({
  accessToken,
  apiBaseUrl,
  currentUserId,
  currentUserRole,
  selectedConversationId = null,
  selectedListingId,
  selectedParticipantId,
}: InboxWorkspaceProps) {
  const router = useRouter();
  const [conversationBuckets, setConversationBuckets] =
    useState<ChatBuckets>(EMPTY_BUCKETS);
  const [inboxView, setInboxView] = useState<InboxView>("active");
  const [activeConversationId, setActiveConversationId] = useState<string | null>(
    selectedConversationId
  );
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [composerMode, setComposerMode] = useState<ComposerMode>("TEXT");
  const [offerAmount, setOfferAmount] = useState("");
  const [offerCurrency, setOfferCurrency] = useState("AED");
  const [attachment, setAttachment] = useState<File | null>(null);
  const [imageUrl, setImageUrl] = useState("");
  const [error, setError] = useState("");
  const [isLoadingConversations, setIsLoadingConversations] = useState(true);
  const [typingUser, setTypingUser] = useState<string | null>(null);
  const [delivered, setDelivered] = useState<Set<string>>(() => new Set());
  const [isSending, setIsSending] = useState(false);
  const [staffReports, setStaffReports] = useState<ChatAdminReports | null>(null);
  const [openMessageMenuId, setOpenMessageMenuId] = useState<string | null>(null);
  const [menuBelow, setMenuBelow] = useState(false);
  const socketRef = useRef<Socket | null>(null);
  const activeIdRef = useRef<string | null>(activeConversationId);
  const inboxLoaded = useRef(false);
  const typingTimeoutRef = useRef<number | null>(null);
  const typingStartedRef = useRef(false);
  const tempIdRef = useRef(0);

  const isStaff = isStaffRole(currentUserRole);
  const [query, setQuery] = useState("");
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [search, setSearch] = useState<string | null>(null);
  const [menu, setMenu] = useState<"actions" | "emoji" | null>(null);
  const [away, setAway] = useState(false);
  const [modal, setModal] = useState<
    | { kind: "block" | "report" | "message"; id?: string }
    | { kind: "image"; url: string; alt: string }
    | null
  >(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const follow = useRef(true);
  const workspace = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const inbox = workspace.current;
    if (!inbox) return;
    const shell = inbox.closest("main")?.parentElement;
    const header = shell?.querySelector(":scope > .marketplace-header");
    // Measure this inbox's position, including the header and page padding.
    // A cached or hidden route can also have a header in the document.
    function fitInbox() {
      if (!inbox?.getClientRects().length) return;
      const top = inbox.getBoundingClientRect().top + window.scrollY;
      if (top > 0) inbox.style.setProperty("--inbox-top", Math.ceil(top) + "px");
    }
    const observer = new ResizeObserver(fitInbox);
    if (header) observer.observe(header);
    observer.observe(inbox);
    window.addEventListener("resize", fitInbox);
    fitInbox();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", fitInbox);
    };
  }, []);

  useEffect(() => {
    if (!menu && !openMessageMenuId) return;
    function close() {
      setMenu(null);
      setOpenMessageMenuId(null);
    }
    function outside(event: PointerEvent) {
      if (event.target instanceof Element && !event.target.closest("[data-im-popover]")) close();
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") close();
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [menu, openMessageMenuId]);

  useEffect(() => {
    if (modal) dialog.current?.showModal();
  }, [modal]);
  const newest = messages.at(-1);
  useEffect(() => {
    const node = thread.current;
    if (node && (follow.current || newest?.senderId === currentUserId))
      node.scrollTop = node.scrollHeight;
  }, [newest?.id, newest?.senderId, currentUserId, activeConversationId, typingUser, search]);
  useEffect(() => {
    const node = thread.current;
    if (!node) return;
    const observer = new ResizeObserver(() => {
      if (follow.current) node.scrollTop = node.scrollHeight;
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [activeConversationId, newest?.conversationId]);
  useEffect(() => {
    const node = input.current;
    if (node) {
      node.style.height = "auto";
      node.style.height = Math.min(116, node.scrollHeight) + "px";
    }
  }, [draft, activeConversationId, composerMode]);

  const apiRequest = useCallback(
    async <T,>(path: string, init: RequestInit = {}) => {
      const response = await fetch(`${apiBaseUrl}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
          ...init.headers,
        },
      });

      if (!response.ok) {
        const data = await response.json().catch(() => null);
        const message = Array.isArray(data?.message) ? data.message[0] : data?.message;
        throw new Error(
          typeof message === "string" ? message : "Request failed. Please try again."
        );
      }

      return (await response.json()) as T;
    },
    [accessToken, apiBaseUrl]
  );

  const patchConversation = useCallback(
    (conversationId: string, updater: (conversation: ChatConversation) => ChatConversation) => {
      setConversationBuckets((current) => updateConversationById(current, conversationId, updater));
    },
    []
  );

  const replaceConversation = useCallback((conversation: ChatConversation) => {
    setConversationBuckets((current) => upsertConversation(current, conversation));
  }, []);

  const applyReadReceipt = useCallback(
    (userId: string, readAt: string, messageIds: string[]) => {
      setMessages((current) =>
        current.map((message) => {
          if (message.senderId !== currentUserId || !messageIds.includes(message.id)) {
            return message;
          }

          if (message.readBy.some((receipt) => receipt.userId === userId)) {
            return message;
          }

          return {
            ...message,
            readBy: [...message.readBy, { userId, readAt }],
          };
        })
      );
    },
    [currentUserId]
  );

  const stopTyping = useCallback((conversationId: string | null) => {
    if (typingTimeoutRef.current) {
      window.clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = null;
    }

    if (!conversationId || !typingStartedRef.current || !socketRef.current?.connected) {
      typingStartedRef.current = false;
      return;
    }

    socketRef.current.emit("typing:stop", { conversationId });
    typingStartedRef.current = false;
  }, []);

  const markConversationRead = useCallback(
    async (conversationId: string) => {
      if (document.hidden || activeIdRef.current !== conversationId) return;
      try {
        await apiRequest<ReadEventPayload>(`/messaging/conversations/${conversationId}/read`, {
          method: "POST",
        });
        patchConversation(conversationId, (conversation) => ({ ...conversation, unreadCount: 0 }));
      } catch {
        setError("Could not save read status. Reopen the chat to retry.");
      }
    },
    [apiRequest, patchConversation]
  );

  const reconcileOutboundMessage = useCallback(
    (tempId: string, realMessage: ChatMessage) => {
      if (activeIdRef.current !== realMessage.conversationId) return;
      setMessages((current) => {
        const withoutTemp = current.filter((message) => message.id !== tempId);
        if (withoutTemp.some((message) => message.id === realMessage.id)) {
          return withoutTemp;
        }

        return [...withoutTemp, realMessage];
      });
      patchConversation(realMessage.conversationId, (conversation) => ({
        ...conversation,
        lastMessage: realMessage,
        updatedAt: realMessage.updatedAt,
        unreadCount: 0,
        archivedAt: null,
      }));
    },
    [patchConversation]
  );

  useEffect(() => {
    activeIdRef.current = activeConversationId;
  }, [activeConversationId]);

  useEffect(() => {
    const socket = io(`${apiBaseUrl}/messaging`, {
      auth: { token: accessToken },
      transports: ["websocket", "polling"],
      tryAllTransports: true,
    });
    socketRef.current = socket;
    socket.on("disconnect", (reason) => {
      if (reason === "io server disconnect") router.refresh();
    });

    let revision = 0;
    let refreshing = false;
    let refreshAgain = false;
    async function synchronize() {
      if (refreshing) {
        refreshAgain = true;
        return;
      }
      refreshing = true;
      try {
        await reloadHistory();
      } finally {
        refreshing = false;
        if (refreshAgain && socketRef.current === socket) {
          refreshAgain = false;
          void synchronize();
        }
      }
    }
    async function reloadHistory() {
      const version = ++revision;
      const id = activeIdRef.current;
      try {
        const [active, archived, history] = await Promise.all([
          apiRequest<ChatConversation[]>("/messaging/conversations"),
          apiRequest<ChatConversation[]>("/messaging/conversations?archived=true"),
          id
            ? apiRequest<ChatMessage[]>(`/messaging/conversations/${id}/messages`)
            : Promise.resolve([]),
        ]);
        if (version !== revision || socketRef.current !== socket || activeIdRef.current !== id)
          return;
        setConversationBuckets({ active, archived });
        if (id) {
          setMessages((current) => [
            ...history,
            ...current.filter((m) => m.id.startsWith("temp-") && m.conversationId === id),
          ]);
          if (
            history.some(
              (m) =>
                m.senderId !== currentUserId && !m.readBy.some((r) => r.userId === currentUserId)
            )
          )
            void markConversationRead(id);
        }
      } catch {
        if (socketRef.current === socket)
          setError("Could not refresh the inbox. Check your connection.");
      }
    }
    const refreshVisible = () => {
      if (!document.hidden) void synchronize();
    };
    const fallback = window.setInterval(() => {
      if (!socket.connected && navigator.onLine) refreshVisible();
    }, 5000);
    document.addEventListener("visibilitychange", refreshVisible);
    window.addEventListener("online", refreshVisible);
    socket.on("conversation:changed", () => {
      setTypingUser(null);
      void synchronize();
    });
    socket.on("disconnect", () => {
      setTypingUser(null);
      typingStartedRef.current = false;
    });
    socket.on("messaging:ready", () => {
      void synchronize();
      if (activeIdRef.current) {
        socket.emit("conversation:join", { conversationId: activeIdRef.current });
      }
    });

    socket.on("message:delivered", ({ messageId }: { messageId: string }) => {
      setDelivered((previous) => new Set(previous).add(messageId));
    });
    socket.on("message:new", (message: ChatMessage, ack?: (id: string) => void) => {
      ack?.(message.id);
      revision++;
      if (refreshing) refreshAgain = true;
      const isActiveThread = message.conversationId === activeIdRef.current;
      if (!isActiveThread) void synchronize();

      if (isActiveThread) {
        setMessages((current) =>
          current.some((item) => item.id === message.id) ? current : [...current, message]
        );

        if (message.senderId !== currentUserId) {
          void markConversationRead(message.conversationId);
        }
      }

      setConversationBuckets((current) => {
        const existing =
          current.active.find((conversation) => conversation.id === message.conversationId) ??
          current.archived.find((conversation) => conversation.id === message.conversationId);

        if (!existing) {
          return current;
        }

        return upsertConversation(current, {
          ...existing,
          lastMessage: message,
          updatedAt: message.updatedAt,
          archivedAt: null,
          unreadCount:
            message.senderId !== currentUserId && (!isActiveThread || document.hidden)
              ? existing.unreadCount + 1
              : 0,
        });
      });
    });

    socket.on("message:read", (payload: ReadEventPayload) => {
      if (payload.conversationId === activeIdRef.current) {
        applyReadReceipt(payload.userId, payload.readAt, payload.messageIds);
      }

      if (payload.userId === currentUserId) {
        patchConversation(payload.conversationId, (conversation) => ({
          ...conversation,
          unreadCount: 0,
        }));
      }
    });

    socket.on(
      "presence:update",
      (payload: { userId: string; online: boolean; onlineUserIds?: string[] }) => {
        const onlineUserIds = new Set(payload.onlineUserIds ?? []);

        setConversationBuckets((current) => ({
          active: current.active.map((conversation) => ({
            ...conversation,
            participants: conversation.participants.map((participant) => ({
              ...participant,
              online: payload.onlineUserIds
                ? onlineUserIds.has(participant.userId)
                : participant.userId === payload.userId
                  ? payload.online
                  : participant.online,
            })),
            counterpart:
              conversation.counterpart &&
              (payload.onlineUserIds
                ? {
                    ...conversation.counterpart,
                    online: onlineUserIds.has(conversation.counterpart.userId),
                  }
                : conversation.counterpart.userId === payload.userId
                  ? { ...conversation.counterpart, online: payload.online }
                  : conversation.counterpart),
          })),
          archived: current.archived.map((conversation) => ({
            ...conversation,
            participants: conversation.participants.map((participant) => ({
              ...participant,
              online: payload.onlineUserIds
                ? onlineUserIds.has(participant.userId)
                : participant.userId === payload.userId
                  ? payload.online
                  : participant.online,
            })),
            counterpart:
              conversation.counterpart &&
              (payload.onlineUserIds
                ? {
                    ...conversation.counterpart,
                    online: onlineUserIds.has(conversation.counterpart.userId),
                  }
                : conversation.counterpart.userId === payload.userId
                  ? { ...conversation.counterpart, online: payload.online }
                  : conversation.counterpart),
          })),
        }));
      }
    );

    socket.on(
      "typing:update",
      (payload: {
        conversationId: string;
        userId: string;
        displayName: string;
        typing: boolean;
      }) => {
        if (payload.conversationId !== activeIdRef.current || payload.userId === currentUserId) {
          return;
        }

        setTypingUser(payload.typing ? payload.displayName : null);
      }
    );

    socket.on("offer:updated", (payload: ChatOfferUpdateResult) => {
      setMessages((current) =>
        current.map((message) =>
          message.id === payload.offerMessage.id ? payload.offerMessage : message
        )
      );
      setConversationBuckets((current) =>
        updateConversationById(current, payload.offerMessage.conversationId, (conversation) => ({
          ...conversation,
          lastMessage:
            conversation.lastMessage?.id === payload.offerMessage.id
              ? payload.offerMessage
              : conversation.lastMessage,
        }))
      );
    });

    socket.on("message:deleted", (message: ChatMessage) => {
      setOpenMessageMenuId((current) => (current === message.id ? null : current));
      if (message.conversationId === activeIdRef.current) {
        setMessages((current) => current.map((item) => (item.id === message.id ? message : item)));
      }

      setConversationBuckets((current) =>
        updateConversationById(current, message.conversationId, (conversation) => ({
          ...conversation,
          lastMessage:
            conversation.lastMessage?.id === message.id ? message : conversation.lastMessage,
          updatedAt:
            conversation.lastMessage?.id === message.id
              ? message.updatedAt
              : conversation.updatedAt,
        }))
      );
    });

    return () => {
      if (activeIdRef.current) {
        stopTyping(activeIdRef.current);
      }
      window.clearInterval(fallback);
      document.removeEventListener("visibilitychange", refreshVisible);
      window.removeEventListener("online", refreshVisible);
      socket.disconnect();
      socketRef.current = null;
    };
  }, [
    accessToken,
    apiBaseUrl,
    apiRequest,
    applyReadReceipt,
    currentUserId,
    markConversationRead,
    patchConversation,
    router,
    stopTyping,
  ]);

  useEffect(() => {
    // A token renewal reconnects the socket and reloads the current thread.
    // Only apply the original URL selection on first load of this keyed inbox.
    if (inboxLoaded.current) return;
    let cancelled = false;

    async function load() {
      setError("");
      setIsLoadingConversations(true);

      try {
        const [active, archived] = await Promise.all([
          apiRequest<ChatConversation[]>("/messaging/conversations"),
          apiRequest<ChatConversation[]>("/messaging/conversations?archived=true"),
        ]);
        if (cancelled) return;
        const reportsPromise = isStaff
          ? apiRequest<ChatAdminReports>("/messaging/admin/reports").catch(() => null)
          : Promise.resolve(null);
        let targetConversation = selectedConversationId
          ? (active.find((conversation) => conversation.id === selectedConversationId) ??
            archived.find((conversation) => conversation.id === selectedConversationId) ??
            null)
          : (active[0] ?? archived[0] ?? null);

        if (selectedListingId) {
          targetConversation = await apiRequest<ChatConversation>("/messaging/conversations", {
            method: "POST",
            body: JSON.stringify({ listingId: selectedListingId }),
          });
        } else if (selectedParticipantId) {
          targetConversation = await apiRequest<ChatConversation>("/messaging/conversations", {
            method: "POST",
            body: JSON.stringify({ participantId: selectedParticipantId }),
          });
        }

        if (
          !selectedConversationId &&
          !selectedParticipantId &&
          !selectedListingId &&
          window.matchMedia("(max-width: 760px)").matches
        )
          targetConversation = null;
        const nextBuckets = targetConversation
          ? upsertConversation(
              {
                active,
                archived,
              },
              targetConversation
            )
          : {
              active,
              archived,
            };
        const nextMessages = targetConversation?.id
          ? await apiRequest<ChatMessage[]>(
              `/messaging/conversations/${targetConversation.id}/messages`
            )
          : [];
        const reports = await reportsPromise;

        if (cancelled) {
          return;
        }

        inboxLoaded.current = true;
        setConversationBuckets(nextBuckets);
        setInboxView(targetConversation?.archivedAt ? "archived" : "active");
        activeIdRef.current = targetConversation?.id ?? null;
        setActiveConversationId(targetConversation?.id ?? null);
        setMessages(nextMessages);
        setStaffReports(reports);

        if (targetConversation?.id) {
          socketRef.current?.emit("conversation:join", {
            conversationId: targetConversation.id,
          });
          await markConversationRead(targetConversation.id);
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(normalizeApiError(loadError, "Could not load conversations."));
        }
      } finally {
        if (!cancelled) {
          setIsLoadingConversations(false);
        }
      }
    }

    void load();

    return () => {
      cancelled = true;
    };
  }, [
    apiRequest,
    isStaff,
    markConversationRead,
    selectedConversationId,
    selectedListingId,
    selectedParticipantId,
  ]);

  const activeConversation =
    conversationBuckets.active.find((conversation) => conversation.id === activeConversationId) ??
    conversationBuckets.archived.find((conversation) => conversation.id === activeConversationId) ??
    null;
  const visibleConversations =
    inboxView === "active" ? conversationBuckets.active : conversationBuckets.archived;
  const otherParticipants =
    activeConversation?.participants.filter(
      (participant) => participant.userId !== currentUserId
    ) ?? [];
  const activeCounterpart = activeConversation?.counterpart ?? otherParticipants[0] ?? null;
  async function openConversation(conversation: ChatConversation, nextView: InboxView) {
    stopTyping(activeIdRef.current);
    setInboxView(nextView);
    setMenu(null);
    setAway(false);
    follow.current = true;
    setSearch(null);
    setError("");
    setActiveConversationId(conversation.id);
    activeIdRef.current = conversation.id;
    setOpenMessageMenuId(null);
    socketRef.current?.emit("conversation:join", { conversationId: conversation.id });
    setMessages([]);
    setAttachment(null);
    setImageUrl("");
    setDraft("");
    setOfferAmount("");
    setComposerMode("TEXT");
    const history = await apiRequest<ChatMessage[]>(
      `/messaging/conversations/${conversation.id}/messages`
    );
    if (activeIdRef.current !== conversation.id) return;
    setMessages((current) => [
      ...history,
      ...current.filter(
        (m) => m.conversationId === conversation.id && !history.some((item) => item.id === m.id)
      ),
    ]);
    setTypingUser(null);
    await markConversationRead(conversation.id);
  }

  async function sendPayloadMessage(
    input:
      | { type: "TEXT"; body: string; payload?: Record<string, unknown> | null }
      | {
          type: "OFFER";
          body?: string | null;
          offerAmount: number;
          offerCurrency: string;
          payload?: Record<string, unknown> | null;
        }
      | {
          type: "IMAGE" | "FILE";
          body?: string | null;
          payload: { url: string; alt?: string; name?: string };
        }
      | {
          type: "LISTING_CARD";
          listingId?: string;
          payload?: Record<string, unknown> | null;
        }
  ) {
    if (
      !activeConversationId ||
      !activeConversation ||
      activeIdRef.current !== activeConversationId
    ) {
      return;
    }

    setIsSending(true);
    setError("");
    const now = new Date().toISOString();
    const tempId = `temp-${now}-${tempIdRef.current++}`;
    const tempMessage: ChatMessage = {
      id: tempId,
      conversationId: activeConversationId,
      senderId: currentUserId,
      senderName: "You",
      senderRole: currentUserRole,
      senderAvatarUrl: null,
      type: input.type,
      body: "body" in input ? (input.body ?? null) : null,
      payload: input.payload ?? null,
      listingId:
        "listingId" in input
          ? (input.listingId ?? activeConversation.listingId)
          : activeConversation.listingId,
      listing: activeConversation.listing,
      offerAmount: input.type === "OFFER" ? input.offerAmount : null,
      offerCurrency: input.type === "OFFER" ? input.offerCurrency : null,
      offerStatus: input.type === "OFFER" ? "PENDING" : null,
      deletedAt: null,
      readBy: [{ userId: currentUserId, readAt: now }],
      createdAt: now,
      updatedAt: now,
    };

    setMessages((current) => [...current, tempMessage]);
    patchConversation(activeConversationId, (conversation) => ({
      ...conversation,
      lastMessage: tempMessage,
      updatedAt: tempMessage.updatedAt,
      unreadCount: 0,
      archivedAt: null,
    }));

    const socket = socketRef.current;

    try {
      if (socket?.connected) {
        await new Promise<void>((resolve, reject) => {
          socket.timeout(10000).emit(
            "message:send",
            {
              conversationId: activeConversationId,
              message: input,
            },
            (timeout: Error | null, response: ChatMessage | { message?: string }) => {
              if (timeout) {
                reject(
                  new Error("Confirmation timed out. Check the conversation before retrying.")
                );
                return;
              }
              if (response && "id" in response) {
                reconcileOutboundMessage(tempId, response);
                resolve();
                return;
              }

              reject(new Error("Could not send your message."));
            }
          );
        });
      } else {
        const message = await apiRequest<ChatMessage>(
          `/messaging/conversations/${activeConversationId}/messages`,
          {
            method: "POST",
            body: JSON.stringify(input),
          }
        );
        reconcileOutboundMessage(tempId, message);
      }

      if (activeIdRef.current !== activeConversationId) return;
      setAttachment(null);
      setComposerMode("TEXT");
      setDraft("");
      setOfferAmount("");
      setImageUrl("");
      stopTyping(activeConversationId);
    } catch (sendError) {
      setMessages((current) => current.filter((message) => message.id !== tempId));
      patchConversation(activeConversationId, (conversation) => ({
        ...conversation,
        lastMessage: conversation.lastMessage?.id === tempId ? null : conversation.lastMessage,
      }));
      setError(normalizeApiError(sendError, "Could not send your message."));
      throw sendError;
    } finally {
      setIsSending(false);
    }
  }

  async function sendComposerMessage() {
    if (!activeConversation || !activeConversationId) {
      return;
    }

    if (!activeConversation.canSend) {
      setError(activeConversation.sendDisabledReason ?? "This conversation is read-only.");
      return;
    }

    try {
      if (composerMode === "OFFER") {
        const amount = Number(offerAmount);
        if (
          !Number.isFinite(amount) ||
          amount <= 0 ||
          amount >= 1e10 ||
          Number(amount.toFixed(2)) !== amount
        ) {
          setError("Enter a positive offer below 10 billion with up to two decimal places.");
          return;
        }

        if (offerCurrency.trim() && !/^[a-z]{3}$/i.test(offerCurrency.trim())) {
          setError("Use a three-letter currency code.");
          return;
        }

        await sendPayloadMessage({
          type: "OFFER",
          body: draft.trim() || null,
          offerAmount: amount,
          offerCurrency:
            offerCurrency.trim().toUpperCase() || activeConversation.listing?.currency || "AED",
          payload: draft.trim() ? { note: draft.trim() } : null,
        });
        return;
      }

      if (composerMode === "IMAGE") {
        if (attachment) {
          setIsSending(true);
          try {
            const url = await prepareAttachment(attachment);
            await sendPayloadMessage({
              type: attachment.type === "application/pdf" ? "FILE" : "IMAGE",
              body: draft.trim() || null,
              payload: { url, name: attachment.name },
            });
          } catch (error) {
            setError(normalizeApiError(error, "Could not send attachment."));
          } finally {
            setIsSending(false);
          }
          return;
        }
        if (!/^https:\/\//i.test(imageUrl.trim())) {
          setError("Choose a file or enter an HTTPS image URL.");
          return;
        }

        await sendPayloadMessage({
          type: "IMAGE",
          body: draft.trim() || null,
          payload: {
            url: imageUrl.trim(),
            alt: draft.trim() || undefined,
          },
        });
        return;
      }

      const body = draft.trim();

      if (!body) {
        return;
      }

      await sendPayloadMessage({
        type: "TEXT",
        body,
      });
    } catch {
      if (composerMode === "TEXT") {
        setDraft((current) => current || draft);
      }
    }
  }

  function handleDraftChange(value: string) {
    setDraft(value);

    if (
      composerMode !== "TEXT" ||
      !activeConversationId ||
      !socketRef.current?.connected ||
      !activeConversation?.canSend
    ) {
      return;
    }

    if (!value.trim()) {
      stopTyping(activeConversationId);
      return;
    }

    if (!typingStartedRef.current) {
      socketRef.current.emit("typing:start", {
        conversationId: activeConversationId,
      });
      typingStartedRef.current = true;
    }

    if (typingTimeoutRef.current) {
      window.clearTimeout(typingTimeoutRef.current);
    }

    typingTimeoutRef.current = window.setTimeout(() => {
      stopTyping(activeConversationId);
    }, 1200);
  }

  async function togglePreference(
    payload: Partial<Pick<ChatConversation, "archivedAt" | "mutedAt">> & {
      archived?: boolean;
      muted?: boolean;
    }
  ) {
    if (!activeConversationId) {
      return;
    }

    const updated = await apiRequest<ChatConversation>(
      `/messaging/conversations/${activeConversationId}/preferences`,
      {
        method: "PATCH",
        body: JSON.stringify({
          archived: payload.archived,
          muted: payload.muted,
        }),
      }
    );
    replaceConversation(updated);
    setInboxView(updated.archivedAt ? "archived" : "active");
  }

  async function shareListingCard() {
    if (!activeConversation?.listing) {
      return;
    }

    try {
      await sendPayloadMessage({
        type: "LISTING_CARD",
        listingId: activeConversation.listing.id,
      });
    } catch {
      return;
    }
  }

  async function reportConversation(reason: string) {
    if (!activeConversationId) {
      return;
    }

    try {
      await apiRequest(`/messaging/conversations/${activeConversationId}/report`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      });
      setError("Conversation report submitted for review.");
    } catch (reportError) {
      setError(normalizeApiError(reportError, "Could not report this conversation."));
    }
  }

  async function blockCounterpart(reason: string) {
    if (!activeConversationId || !activeCounterpart) {
      return;
    }

    try {
      const updated = await apiRequest<ChatConversation>(
        `/messaging/conversations/${activeConversationId}/block`,
        {
          method: "POST",
          body: JSON.stringify({ reason: reason ?? undefined }),
        }
      );
      replaceConversation(updated);
      setError(`${activeCounterpart.displayName} has been blocked for this marketplace chat.`);
    } catch (blockError) {
      setError(normalizeApiError(blockError, "Could not block this user."));
    }
  }

  async function reportMessage(messageId: string, reason: string) {
    try {
      await apiRequest(`/messaging/messages/${messageId}/report`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      });
      setError("Message report submitted for review.");
    } catch (reportError) {
      setError(normalizeApiError(reportError, "Could not report this message."));
    }
  }

  async function updateOfferStatus(message: ChatMessage, status: "ACCEPTED" | "DECLINED") {
    if (!activeConversationId) {
      return;
    }

    try {
      const socket = socketRef.current;

      if (socket?.connected) {
        const result = await new Promise<ChatOfferUpdateResult>((resolve, reject) => {
          socket.timeout(10000).emit(
            "offer:update",
            {
              messageId: message.id,
              conversationId: activeConversationId,
              update: { status },
            },
            (timeout: Error | null, response: ChatOfferUpdateResult | { message?: string }) => {
              if (timeout) {
                reject(
                  new Error("Confirmation timed out. Check the conversation before retrying.")
                );
                return;
              }
              if (response && "offerMessage" in response) {
                resolve(response);
                return;
              }

              reject(new Error("Could not update the offer."));
            }
          );
        });

        setMessages((current) =>
          current.map((item) => (item.id === result.offerMessage.id ? result.offerMessage : item))
        );
        return;
      }

      const result = await apiRequest<ChatOfferUpdateResult>(
        `/messaging/messages/${message.id}/offer`,
        {
          method: "PATCH",
          body: JSON.stringify({ status }),
        }
      );

      if (activeIdRef.current !== activeConversationId) return;
      setMessages((current) => [
        ...current
          .filter((item) => item.id !== result.systemMessage.id)
          .map((item) => (item.id === result.offerMessage.id ? result.offerMessage : item)),
        result.systemMessage,
      ]);
    } catch (offerError) {
      setError(normalizeApiError(offerError, "Could not update the offer."));
    }
  }

  async function deleteMessage(message: ChatMessage, scope: "me" | "everyone") {
    if (!activeConversationId || message.deletedAt) {
      return;
    }

    try {
      setOpenMessageMenuId(null);
      const socket = socketRef.current;

      if (socket?.connected) {
        const deleted = await new Promise<ChatDeleteMessageResult>((resolve, reject) => {
          socket.timeout(10000).emit(
            "message:delete",
            {
              messageId: message.id,
              conversationId: activeConversationId,
              scope,
            },
            (timeout: Error | null, response: ChatDeleteMessageResult | { message?: string }) => {
              if (timeout) {
                reject(
                  new Error("Confirmation timed out. Check the conversation before retrying.")
                );
                return;
              }
              if (response && "scope" in response) {
                resolve(response);
                return;
              }

              reject(new Error("Could not delete the message."));
            }
          );
        });

        if (deleted.scope === "everyone") {
          setMessages((current) =>
            current.map((item) => (item.id === deleted.message.id ? deleted.message : item))
          );
          patchConversation(activeConversationId, (conversation) => ({
            ...conversation,
            lastMessage:
              conversation.lastMessage?.id === deleted.message.id
                ? deleted.message
                : conversation.lastMessage,
            updatedAt:
              conversation.lastMessage?.id === deleted.message.id
                ? deleted.updatedAt
                : conversation.updatedAt,
          }));
        } else {
          setMessages((current) => current.filter((item) => item.id !== deleted.messageId));
          patchConversation(activeConversationId, (conversation) => ({
            ...conversation,
            lastMessage:
              conversation.lastMessage?.id === deleted.messageId
                ? deleted.lastMessage
                : conversation.lastMessage,
            updatedAt:
              conversation.lastMessage?.id === deleted.messageId
                ? deleted.updatedAt
                : conversation.updatedAt,
          }));
        }
        return;
      }

      const deleted = await apiRequest<ChatDeleteMessageResult>(
        `/messaging/messages/${message.id}?scope=${scope}`,
        {
          method: "DELETE",
        }
      );
      if (deleted.scope === "everyone") {
        setMessages((current) =>
          current.map((item) => (item.id === deleted.message.id ? deleted.message : item))
        );
        patchConversation(activeConversationId, (conversation) => ({
          ...conversation,
          lastMessage:
            conversation.lastMessage?.id === deleted.message.id
              ? deleted.message
              : conversation.lastMessage,
          updatedAt:
            conversation.lastMessage?.id === deleted.message.id
              ? deleted.updatedAt
              : conversation.updatedAt,
        }));
      } else {
        setMessages((current) => current.filter((item) => item.id !== deleted.messageId));
        patchConversation(activeConversationId, (conversation) => ({
          ...conversation,
          lastMessage:
            conversation.lastMessage?.id === deleted.messageId
              ? deleted.lastMessage
              : conversation.lastMessage,
          updatedAt:
            conversation.lastMessage?.id === deleted.messageId
              ? deleted.updatedAt
              : conversation.updatedAt,
        }));
      }
    } catch (deleteError) {
      setError(normalizeApiError(deleteError, "Could not delete that message."));
    }
  }

  const listing = activeConversation?.listing;
  const canOffer = listing && listing.sellerId !== currentUserId;
  const locked = !activeConversation?.canSend;
  const matches = visibleConversations.filter(
    (c) =>
      (!onlyUnread || c.unreadCount > 0) &&
      [
        c.counterpart?.displayName,
        c.title,
        c.listing?.title,
        messagePreview(c.lastMessage, currentUserId),
      ].some((text) => text?.toLowerCase().includes(query.trim().toLowerCase()))
  );
  const unread = conversationBuckets.active.reduce((total, c) => total + c.unreadCount, 0);
  const results = search?.trim()
    ? messages.filter((m) =>
        [
          messagePreview(m, currentUserId),
          m.body,
          m.offerStatus,
          m.type === "LISTING_CARD" ? m.listing?.title : null,
          m.payload?.name,
        ].some(
          (text) =>
            typeof text === "string" && text.toLowerCase().includes(search.trim().toLowerCase())
        )
      )
    : messages;
  function preference(change: { archived?: boolean; muted?: boolean }) {
    setMenu(null);
    setOnlyUnread(false);
    void togglePreference(change).catch((e) =>
      setError(normalizeApiError(e, "Could not update conversation."))
    );
  }
  function chooseMode(mode: ComposerMode) {
    stopTyping(activeConversationId);
    setMenu(null);
    setError("");
    setComposerMode(mode);
    if (mode === "OFFER") setOfferCurrency(listing?.currency ?? "AED");
    if (mode !== "IMAGE") {
      setAttachment(null);
      setImageUrl("");
    }
    if (mode === "TEXT") input.current?.focus();
  }
  function toggleMenu(next: NonNullable<typeof menu>) {
    setOpenMessageMenuId(null);
    setMenu(menu === next ? null : next);
  }
  function showModal(action: NonNullable<typeof modal>) {
    setMenu(null);
    setOpenMessageMenuId(null);
    setModal(action);
  }
  function renderMessageBody(message: ChatMessage) {
    if (message.deletedAt) return <em>This message was deleted</em>;
    if (message.type === "LISTING_CARD" && message.listing)
      return <ListingSummary listing={message.listing} />;
    if (message.type === "OFFER")
      return (
        <div className="im-offer">
          <div className="im-line">
            <Icon name="tag" size={16} />
            {message.senderId === currentUserId ? "Your offer" : "Offer received"}
            <span className="im-state" data-state={message.offerStatus}>
              {message.offerStatus === "ACCEPTED" && <Icon name="check" size={14} />}
              {message.offerStatus?.toLowerCase()}
            </span>
          </div>
          <strong>
            {message.offerCurrency} {message.offerAmount?.toLocaleString()}
          </strong>
          {message.body && <p>{message.body}</p>}
          {message.senderId !== currentUserId &&
            listing?.sellerId === currentUserId &&
            message.offerStatus === "PENDING" &&
            !locked && (
              <div className="im-line">
                <button
                  className="im-primary"
                  onClick={() => void updateOfferStatus(message, "ACCEPTED")}
                >
                  Accept
                </button>
                <button
                  className="im-outline"
                  onClick={() => void updateOfferStatus(message, "DECLINED")}
                >
                  Decline
                </button>
              </div>
            )}
        </div>
      );
    const image = message.type === "IMAGE" && getImagePayload(message);
    const file = message.type === "FILE" && getFilePayload(message);
    return (
      <>
        {image && (
          <button
            className="im-preview"
            onClick={() => showModal({ kind: "image", ...image })}
            aria-label="Expand image"
          >
            <img
              src={image.url}
              alt={image.alt}
              referrerPolicy="no-referrer"
              onLoad={() => {
                if (thread.current && follow.current)
                  thread.current.scrollTop = thread.current.scrollHeight;
              }}
            />
          </button>
        )}
        {file && file.url && (
          <a
            className="im-file"
            href={file.url}
            download={file.name}
            target="_blank"
            rel="noreferrer"
          >
            <Icon name="file" />
            {file.name}
            <Icon name="down" size={16} />
          </a>
        )}
        {message.body && <p>{message.body}</p>}
      </>
    );
  }

  return (
    <div ref={workspace} className="inbox-ui" data-open={Boolean(activeConversation)}>
      <aside className="im-sidebar">
        <div className="im-sidebar-head">
          <div className="im-line">
            <h1>Messages</h1>
            {unread > 0 && <span className="im-badge">{unread}</span>}
            <button
              className="im-icon"
              title={
                inboxView === "archived" ? "Show active conversations" : "Archived conversations"
              }
              aria-label="Archived conversations"
              aria-pressed={inboxView === "archived"}
              onClick={() => {
                setInboxView(inboxView === "archived" ? "active" : "archived");
                setOnlyUnread(false);
              }}
            >
              <Icon name="archive" size={21} />
            </button>
          </div>
          <label className="im-search">
            <Icon name="search" size={18} />
            <input
              type="search"
              placeholder="Search conversations"
              aria-label="Search conversations"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div className="im-tabs">
            {(["All", "Unread", "Archived"] as const).map((tab) => (
              <button
                key={tab}
                aria-pressed={
                  tab === (inboxView === "archived" ? "Archived" : onlyUnread ? "Unread" : "All")
                }
                onClick={() => {
                  setInboxView(tab === "Archived" ? "archived" : "active");
                  setOnlyUnread(tab === "Unread");
                }}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>
        <div className="im-list">
          {matches.map((c) => (
            <button
              key={c.id}
              className="im-conversation"
              aria-current={c.id === activeConversationId}
              onClick={() => {
                if (c.id === activeConversationId) return;
                void openConversation(c, inboxView).catch((e) =>
                  setError(normalizeApiError(e, "Could not open chat."))
                );
              }}
            >
              <Avatar person={c.counterpart} />
              <span className="im-summary">
                <span className="im-line">
                  <strong>{c.counterpart?.displayName || c.title}</strong>
                  {c.mutedAt && <Icon name="mute" size={14} />}
                  <time>{formatConversationTimestamp(c.updatedAt)}</time>
                </span>
                {c.listing && <span className="im-subject">{c.listing.title}</span>}
                <span className="im-line">
                  <span>
                    {c.lastMessage?.senderId === currentUserId && c.lastMessage.type !== "SYSTEM"
                      ? "You: "
                      : ""}
                    {messagePreview(c.lastMessage, currentUserId)}
                  </span>
                  {c.unreadCount > 0 && <b className="im-badge">{c.unreadCount}</b>}
                </span>
              </span>
            </button>
          ))}
          {!matches.length && (
            <div className="im-empty">
              <Icon name="chat" size={30} />
              {isLoadingConversations
                ? "Loading conversations…"
                : query
                  ? "No conversations found"
                  : onlyUnread
                    ? "You’re all caught up"
                    : inboxView === "archived"
                      ? "No archived chats"
                      : "No conversations yet"}
            </div>
          )}
        </div>
        {isStaff && staffReports && (
          <div className="im-queue">
            <strong>Staff queue</strong>
            <p>
              {staffReports.conversationReports.length} conversation reports ·{" "}
              {staffReports.messageReports.length} message reports
            </p>
            {staffReports.conversationReports.slice(0, 2).map((r) => (
              <p key={r.id}>
                {r.listingTitle ?? "Conversation"} · {r.reason}
              </p>
            ))}
          </div>
        )}
        {!activeConversation && error && (
          <p role="alert" className="im-note">
            {error}
          </p>
        )}
      </aside>
      <section className="im-chat" aria-label="Conversation">
        {activeConversation ? (
          <>
            <header className="im-head">
              <button
                className="im-icon im-back"
                aria-label="Back to conversations"
                onClick={() => {
                  stopTyping(activeConversationId);
                  activeIdRef.current = null;
                  setActiveConversationId(null);
                  setMessages([]);
                  setSearch(null);
                  setError("");
                }}
              >
                <Icon name="back" />
              </button>
              <Avatar person={activeCounterpart} />
              <div className="im-person">
                <h2>{activeCounterpart?.displayName ?? activeConversation.title}</h2>
                <span>
                  {typingUser ? "Typing…" : activeCounterpart?.online ? <b>Online</b> : "Offline"}
                  {activeCounterpart && (
                    <>
                      {" "}
                      · <span>{activeCounterpart.role.toLowerCase()}</span>
                    </>
                  )}
                </span>
              </div>
              <button
                className="im-icon"
                title="Search messages"
                aria-label="Search messages"
                aria-pressed={search !== null}
                onClick={() => setSearch(search === null ? "" : null)}
              >
                <Icon name="search" size={21} />
              </button>
              <button
                className="im-icon"
                title={activeConversation.mutedAt ? "Unmute" : "Mute"}
                aria-label={activeConversation.mutedAt ? "Unmute" : "Mute"}
                aria-pressed={!!activeConversation.mutedAt}
                onClick={() => preference({ muted: !activeConversation.mutedAt })}
              >
                <Icon name={activeConversation.mutedAt ? "mute" : "bell"} size={21} />
              </button>
              <div className="im-anchor" data-im-popover>
                <button
                  className="im-icon"
                  aria-label="Conversation options"
                  title="Conversation options"
                  aria-expanded={menu === "actions"}
                  onClick={() => toggleMenu("actions")}
                >
                  <Icon name="more" size={21} />
                </button>
                {menu === "actions" && (
                  <div className="im-menu">
                    {listing && (
                      <button
                        disabled={locked || isSending}
                        onClick={() => {
                          setMenu(null);
                          void shareListingCard();
                        }}
                      >
                        <Icon name="share" />
                        Share listing card
                      </button>
                    )}
                    <button
                      onClick={() => preference({ archived: !activeConversation.archivedAt })}
                    >
                      <Icon name="archive" />
                      {activeConversation.archivedAt ? "Unarchive" : "Archive"}
                    </button>
                    <button onClick={() => showModal({ kind: "report" })}>
                      <Icon name="flag" />
                      Report conversation
                    </button>
                    {!activeConversation.blockedByMe &&
                      activeCounterpart &&
                      !isStaffRole(activeCounterpart.role) && (
                        <button className="im-danger" onClick={() => showModal({ kind: "block" })}>
                          <Icon name="block" />
                          Block user
                        </button>
                      )}
                  </div>
                )}
              </div>
            </header>
            {listing && (
              <div className="im-context">
                <ListingSummary listing={listing} />
                {listing.status !== "ACTIVE" && (
                  <span className="im-state">{listing.status.toLowerCase()}</span>
                )}
                {canOffer && (
                  <button
                    className="im-outline"
                    disabled={locked || isSending}
                    aria-pressed={composerMode === "OFFER"}
                    onClick={() => chooseMode(composerMode === "OFFER" ? "TEXT" : "OFFER")}
                  >
                    <Icon name="tag" size={16} />
                    Make offer
                  </button>
                )}
              </div>
            )}
            {search !== null && (
              <div className="im-line im-filter">
                <label className="im-search">
                  <Icon name="search" />
                  <input
                    autoFocus
                    placeholder="Search in this chat"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") setSearch(null);
                    }}
                  />
                  {results.length}
                </label>
                <button
                  className="im-icon"
                  aria-label="Close search"
                  onClick={() => setSearch(null)}
                >
                  <Icon name="close" />
                </button>
              </div>
            )}
            <div className="im-canvas">
              <div
                ref={thread}
                className="im-thread"
                role="log"
                aria-label="Messages"
                onScroll={(e) => {
                  const node = e.currentTarget;
                  follow.current = node.scrollHeight - node.clientHeight - node.scrollTop < 85;
                  setAway(!follow.current);
                }}
              >
                {!results.length && (
                  <div className="im-empty">
                    <Icon name="chat" size={32} />
                    {search ? "No matching messages" : "Start the conversation"}
                  </div>
                )}
                {results.map((message, index) => {
                  const mine = message.senderId === currentUserId;
                  const system = message.type === "SYSTEM";
                  const date = dayLabel(message.createdAt);
                  const previous = results[index - 1];
                  const showDate = !previous || dayLabel(previous.createdAt) !== date;
                  const grouped =
                    !showDate &&
                    previous.type !== "SYSTEM" &&
                    previous.senderId === message.senderId &&
                    Date.parse(message.createdAt) - Date.parse(previous.createdAt) < 5 * 60_000;
                  const pending = message.id.startsWith("temp-");
                  const read = message.readBy.some((r) => r.userId !== currentUserId);
                  const status = pending
                    ? "Sending"
                    : read
                      ? "Read"
                      : delivered.has(message.id)
                        ? "Delivered"
                        : "Sent";
                  const rich =
                    !message.deletedAt &&
                    ["OFFER", "LISTING_CARD", "FILE", "IMAGE"].includes(message.type);
                  return (
                    <Fragment key={message.id}>
                      {showDate && (
                        <div className="im-day">
                          <span>{date}</span>
                        </div>
                      )}
                      {system ? (
                        <div className="im-system">{message.body ?? "Conversation updated"}</div>
                      ) : (
                        <article className="im-row" data-mine={mine} data-grouped={grouped}>
                          {!mine && !grouped && <Avatar person={activeCounterpart} />}
                          <div className="im-stack">
                            <div className="im-bubble" data-rich={rich}>
                              {renderMessageBody(message)}
                              <div className="im-meta">
                                <time dateTime={message.createdAt}>
                                  {formatMessageTimestamp(message.createdAt)}
                                </time>
                                {mine && !message.deletedAt && (
                                  <span title={status} aria-label={status} data-read={read}>
                                    {pending ? (
                                      "Sending…"
                                    ) : (
                                      <Icon name={status === "Sent" ? "check" : "read"} size={16} />
                                    )}
                                  </span>
                                )}
                              </div>
                            </div>
                            {!pending && !message.deletedAt && (
                              <div className="im-actions" data-im-popover>
                                <button
                                  className="im-options"
                                  aria-label="Message options"
                                  aria-expanded={openMessageMenuId === message.id}
                                  onClick={(event) => {
                                    const top = thread.current?.getBoundingClientRect().top ?? 0;
                                    setMenuBelow(
                                      event.currentTarget.getBoundingClientRect().top - top < 105
                                    );
                                    setMenu(null);
                                    setOpenMessageMenuId(
                                      openMessageMenuId === message.id ? null : message.id
                                    );
                                  }}
                                >
                                  <Icon name="more" size={16} />
                                </button>
                                {openMessageMenuId === message.id && (
                                  <div className="im-menu" data-below={menuBelow}>
                                    <button onClick={() => void deleteMessage(message, "me")}>
                                      Delete for me
                                    </button>
                                    {mine ? (
                                      <button
                                        disabled={!canDeleteForEveryone(message, currentUserId)}
                                        title="Available for 15 minutes on unresolved messages"
                                        onClick={() => void deleteMessage(message, "everyone")}
                                      >
                                        Delete for everyone
                                      </button>
                                    ) : (
                                      <button
                                        onClick={() =>
                                          showModal({ kind: "message", id: message.id })
                                        }
                                      >
                                        Report message
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        </article>
                      )}
                    </Fragment>
                  );
                })}
                {typingUser && <div className="im-typing">{typingUser} is typing…</div>}
              </div>
              {away && (
                <button
                  className="im-icon im-jump"
                  aria-label="Jump to latest message"
                  onClick={() => {
                    if (thread.current) thread.current.scrollTop = thread.current.scrollHeight;
                  }}
                >
                  <Icon name="down" />
                </button>
              )}
            </div>
            {error && (
              <div role="status" className="im-note">
                {error}
                <button className="im-icon" aria-label="Dismiss" onClick={() => setError("")}>
                  <Icon name="close" size={16} />
                </button>
              </div>
            )}
            {locked ? (
              <div className="im-note">
                <Icon name="block" />
                {activeConversation.sendDisabledReason ?? "This conversation is read-only."}
              </div>
            ) : (
              <form
                className="im-compose"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!isSending) {
                    setMenu(null);
                    setSearch(null);
                    follow.current = true;
                    void sendComposerMessage();
                  }
                }}
              >
                {composerMode !== "TEXT" && (
                  <div className="im-tray">
                    {composerMode === "OFFER" ? (
                      <>
                        <Icon name="tag" />
                        <input
                          autoFocus
                          placeholder="Offer amount"
                          aria-label="Offer amount"
                          inputMode="decimal"
                          value={offerAmount}
                          onChange={(e) => setOfferAmount(e.target.value)}
                        />
                        <input
                          className="im-currency"
                          placeholder="Currency"
                          aria-label="Currency"
                          maxLength={3}
                          value={offerCurrency}
                          onChange={(e) => setOfferCurrency(e.target.value.toUpperCase())}
                        />
                      </>
                    ) : (
                      <>
                        <label className="im-choose">
                          <Icon name="attach" size={17} />
                          {attachment ? "Replace" : "Choose file"}
                          <input
                            type="file"
                            className="sr-only"
                            aria-label="Attach image or PDF"
                            accept="image/jpeg,image/png,image/webp,application/pdf"
                            disabled={isSending}
                            onChange={(e) => {
                              setAttachment(e.target.files?.[0] ?? null);
                              setImageUrl("");
                            }}
                          />
                        </label>
                        {attachment ? (
                          <span>{attachment.name}</span>
                        ) : (
                          <input
                            placeholder="or paste an HTTPS image URL"
                            aria-label="Image URL"
                            value={imageUrl}
                            onChange={(e) => setImageUrl(e.target.value)}
                          />
                        )}
                      </>
                    )}
                    <button
                      type="button"
                      className="im-icon"
                      aria-label="Cancel and return to text"
                      onClick={() => chooseMode("TEXT")}
                    >
                      <Icon name="close" />
                    </button>
                  </div>
                )}
                {composerMode === "IMAGE" && !attachment && (
                  <p className="im-hint">JPEG, PNG or WebP up to 10 MB · PDF up to 512 KB</p>
                )}
                <div className="im-write">
                  <button
                    type="button"
                    className="im-icon"
                    aria-label="Attachments"
                    title="Attach image or PDF"
                    disabled={isSending}
                    aria-pressed={composerMode === "IMAGE"}
                    onClick={() => chooseMode(composerMode === "IMAGE" ? "TEXT" : "IMAGE")}
                  >
                    <Icon name="attach" size={21} />
                  </button>
                  <textarea
                    rows={1}
                    maxLength={4000}
                    ref={input}
                    aria-label="Message"
                    placeholder={
                      composerMode === "OFFER"
                        ? "Add a note (optional)"
                        : composerMode === "IMAGE"
                          ? "Add a caption (optional)"
                          : "Type a message…"
                    }
                    value={draft}
                    onChange={(e) => handleDraftChange(e.target.value)}
                    readOnly={isSending}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        e.currentTarget.form?.requestSubmit();
                      }
                    }}
                  />
                  <div className="im-anchor" data-im-popover>
                    <button
                      type="button"
                      className="im-icon"
                      title="Emoji"
                      aria-label="Emoji"
                      disabled={isSending}
                      aria-expanded={menu === "emoji"}
                      onClick={() => toggleMenu("emoji")}
                    >
                      <Icon name="smile" size={22} />
                    </button>
                    {menu === "emoji" && (
                      <div className="im-menu im-emoji">
                        {[
                          "😊",
                          "👍",
                          "👋",
                          "🙏",
                          "❤️",
                          "😄",
                          "🤝",
                          "✅",
                          "🎉",
                          "👌",
                          "😅",
                          "🤔",
                        ].map((emoji) => (
                          <button
                            type="button"
                            key={emoji}
                            onClick={() => {
                              if ((draft + emoji).length <= 4000) handleDraftChange(draft + emoji);
                              setMenu(null);
                              input.current?.focus();
                            }}
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <button
                    type="submit"
                    disabled={isSending || (composerMode === "TEXT" && !draft.trim())}
                    className="im-primary im-send"
                    title="Send"
                    aria-label={composerMode === "OFFER" ? "Send offer" : "Send"}
                  >
                    {composerMode === "OFFER" && <span>Send offer</span>}
                    <Icon name="send" size={19} />
                  </button>
                </div>
              </form>
            )}
          </>
        ) : (
          <div className="im-empty">
            <Icon name="chat" size={40} />
            <strong>
              {isLoadingConversations ? "Loading messages…" : "Select a conversation"}
            </strong>
            {!isLoadingConversations && <Link href="/">Browse listings</Link>}
          </div>
        )}
      </section>
      <dialog
        ref={dialog}
        className="im-dialog"
        aria-label={modal?.kind === "image" ? "Image preview" : "Conversation action"}
        onClose={() => setModal(null)}
      >
        {modal &&
          (modal.kind === "image" ? (
            <>
              <button
                aria-label="Close preview"
                className="im-icon"
                onClick={() => dialog.current?.close()}
              >
                <Icon name="close" />
              </button>
              <img src={modal.url} alt={modal.alt} referrerPolicy="no-referrer" />
            </>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const reason = String(new FormData(e.currentTarget).get("reason") ?? "").trim();
                if (modal.kind !== "block" && reason.length < 3) return;
                dialog.current?.close();
                if (modal.kind === "block") void blockCounterpart(reason);
                else if (modal.kind === "message" && modal.id) void reportMessage(modal.id, reason);
                else void reportConversation(reason);
              }}
            >
              <h2>
                {modal.kind === "block"
                  ? "Block " + activeCounterpart?.displayName + "?"
                  : modal.kind === "message"
                    ? "Report message"
                    : "Report conversation"}
              </h2>
              <p>
                {modal.kind === "block"
                  ? "Both of you will be unable to send messages or offers across all listings. Chat history stays available."
                  : "Tell the support team what happened so they can review your report."}
              </p>
              <input
                aria-label="Reason"
                name="reason"
                placeholder={modal.kind === "block" ? "Reason (optional)" : "Reason for reporting"}
                required={modal.kind !== "block"}
                pattern={modal.kind === "block" ? undefined : ".*\\S.*\\S.*\\S.*"}
                maxLength={120}
              />
              <div className="im-line">
                <button
                  type="button"
                  className="im-outline"
                  onClick={() => dialog.current?.close()}
                >
                  Cancel
                </button>
                <button className="im-primary" type="submit">
                  {modal.kind === "block" ? "Block user" : "Submit report"}
                </button>
              </div>
            </form>
          ))}
      </dialog>
    </div>
  );
}
