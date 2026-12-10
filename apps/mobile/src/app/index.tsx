import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PanResponder, Platform, View, useWindowDimensions } from "react-native";
import { router } from "expo-router";
import { MailOpen } from "lucide-react-native";
import { messageKey, type MessageHeader } from "@mail-app/api-client";
import { EmptyState } from "@/src/components/kit";
import { MessageList } from "@/src/components/MessageList";
import { Reader } from "@/src/components/Reader";
import { ReaderPane } from "@/src/components/ReaderPane";
import { useIsWide } from "@/src/lib/format";
import { useMail } from "@/src/lib/mail";
import { loadJson, saveJson } from "@/src/lib/storage";

const LIST_WIDTH_KEY = "mail.listWidth";
const DEFAULT_LIST_WIDTH = 380;
const MIN_LIST_WIDTH = 300;
/** Room kept for the sidebar and a readable message. */
const SIDEBAR_WIDTH = 264;
const MIN_READER_WIDTH = 420;

/** The list's width on wide screens: dragged by the divider, remembered on this device. */
function useListWidth() {
  const { width: windowWidth } = useWindowDimensions();
  const [saved, setSaved] = useState(DEFAULT_LIST_WIDTH);
  const max = Math.max(MIN_LIST_WIDTH, windowWidth - SIDEBAR_WIDTH - MIN_READER_WIDTH);
  const clamp = useCallback((w: number) => Math.round(Math.min(max, Math.max(MIN_LIST_WIDTH, w))), [max]);

  useEffect(() => {
    void loadJson<number>(LIST_WIDTH_KEY).then((w) => typeof w === "number" && setSaved(w));
  }, []);

  const [dragging, setDragging] = useState<number | null>(null);
  const start = useRef(0);
  const latest = useRef({ saved, clamp });
  latest.current = { saved, clamp };

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          start.current = latest.current.clamp(latest.current.saved);
          setDragging(start.current);
        },
        onPanResponderMove: (_e, g) => setDragging(latest.current.clamp(start.current + g.dx)),
        onPanResponderRelease: (_e, g) => {
          const next = latest.current.clamp(start.current + g.dx);
          setDragging(null);
          setSaved(next);
          void saveJson(LIST_WIDTH_KEY, next);
        },
        onPanResponderTerminate: () => setDragging(null),
      }),
    [],
  );

  const reset = useCallback(() => {
    setSaved(DEFAULT_LIST_WIDTH);
    void saveJson(LIST_WIDTH_KEY, DEFAULT_LIST_WIDTH);
  }, []);

  return { width: dragging ?? clamp(saved), dragging: dragging !== null, responder, reset };
}

/** The draggable line between the list and the reader. Double-click resets the width. */
function Divider({ split }: { split: ReturnType<typeof useListWidth> }) {
  const [hovered, setHovered] = useState(false);
  const web = Platform.OS === "web" ? ({ cursor: "col-resize", userSelect: "none" } as object) : {};
  const active = hovered || split.dragging;
  return (
    <View
      {...split.responder.panHandlers}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      {...(Platform.OS === "web" ? { onDoubleClick: split.reset } : {})}
      accessibilityRole="adjustable"
      accessibilityLabel="Resize the message list"
      style={[{ width: 9, marginHorizontal: -4, zIndex: 5, alignItems: "center" }, web]}
    >
      <View className={`h-full ${active ? "w-0.5 bg-primary" : "w-px bg-border"}`} />
    </View>
  );
}

/** Message list; on wide screens with the reader beside it. */
export default function InboxScreen() {
  const isWide = useIsWide();
  const { list, selectedKey, setSelectedKey, folders } = useMail();
  const selected = list.messages.find((m) => messageKey(m) === selectedKey);
  const split = useListWidth();

  const open = useCallback(
    (m: MessageHeader) => {
      // A draft opens where it can be finished: in Compose.
      if (folders[m.accountId]?.find((f) => f.path === m.folder)?.role === "drafts") {
        router.push({ pathname: "/compose", params: { mode: "draft", accountId: m.accountId, folder: m.folder, uid: String(m.uid) } });
        return;
      }
      if (isWide) setSelectedKey(messageKey(m));
      else router.push({ pathname: "/message", params: { accountId: m.accountId, folder: m.folder, uid: String(m.uid) } });
    },
    [isWide, setSelectedKey, folders],
  );

  if (!isWide) return <MessageList onOpen={open} isWide={false} />;

  return (
    // While dragging, nothing else takes the pointer (no text selection, no iframe stealing moves).
    <View className="flex-1 flex-row" style={split.dragging && Platform.OS === "web" ? ({ userSelect: "none", cursor: "col-resize" } as object) : undefined}>
      <View style={{ width: split.width }}>
        <MessageList onOpen={open} isWide />
      </View>
      <Divider split={split} />
      <View className="flex-1" pointerEvents={split.dragging ? "none" : "auto"}>
        <ReaderPane>
        {selected ? (
          <Reader
            key={selectedKey}
            accountId={selected.accountId}
            folder={selected.folder}
            uid={selected.uid}
            onClosed={() => setSelectedKey(null)}
          />
        ) : (
          <EmptyState icon={MailOpen} title="No message selected" message="Pick a message from the list to read it." />
        )}
        </ReaderPane>
      </View>
    </View>
  );
}
