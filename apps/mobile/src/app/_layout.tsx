import "@/globals.css";
import { useEffect, useState, type ReactNode } from "react";
import { Platform, View } from "react-native";
import { router, Stack, usePathname } from "expo-router";
import { StatusBar } from "expo-status-bar";
import {
  CalendarDays,
  Contact as ContactIcon,
  Clock,
  Lock,
  Mail,
  PanelLeftClose,
  PanelLeftOpen,
  PenSquare,
  Settings,
} from "lucide-react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { GluestackUIProvider } from "@/components/ui/gluestack-ui-provider";
import { Text } from "@/components/ui/text";
import { ConnectScreen } from "@/src/components/ConnectScreen";
import { ConfirmProvider, IconButton, Loading } from "@/src/components/kit";
import { MailboxNav } from "@/src/components/MailboxNav";
import { LockScreen } from "@/src/components/LockScreen";
import { MinimizedDrafts } from "@/src/components/MinimizedDrafts";
import { AiProvider } from "@/src/lib/ai";
import { FollowUpsProvider } from "@/src/lib/followUps";
import { ConnectionProvider, useConnection } from "@/src/lib/connection";
import { ContactsProvider } from "@/src/lib/contacts";
import { DraftsProvider } from "@/src/lib/drafts";
import { LockProvider, useLock } from "@/src/lib/lock";
import { blockContextMenu } from "@/src/lib/contextMenu";
import { useIsWide } from "@/src/lib/format";
import { MailProvider } from "@/src/lib/mail";
import { NotificationsProvider } from "@/src/lib/notifications";
import { isPopout } from "@/src/lib/popout";
import { useMailtoLinks } from "@/src/lib/mailto";
import { loadJson, saveJson } from "@/src/lib/storage";
import { ThemeModeProvider, useColors, useSurfaceVars } from "@/src/lib/theme";
import { useUnreadBadge } from "@/src/lib/unread";

function Screens() {
  const colors = useColors();
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
        animation: "slide_from_right",
      }}
    >
      <Stack.Screen name="index" />
      <Stack.Screen name="message" />
      <Stack.Screen name="mailboxes" options={{ animation: "slide_from_left" }} />
      <Stack.Screen name="compose" options={{ animation: "slide_from_bottom" }} />
      <Stack.Screen name="scheduled" />
      <Stack.Screen name="contacts" />
      <Stack.Screen name="calendar" />
      <Stack.Screen name="event" options={{ animation: "slide_from_bottom" }} />
      <Stack.Screen name="settings" />
    </Stack>
  );
}

const SIDEBAR_COLLAPSED_KEY = "mail.sidebarCollapsed";

/**
 * Wide screens (desktop, tablets): a sidebar next to the screens. It can be
 * collapsed to a narrow strip of icons; the choice is kept on this device.
 */
function Sidebar() {
  const colors = useColors();
  const lock = useLock();
  const [collapsed, setCollapsedState] = useState(false);
  useEffect(() => {
    void loadJson<boolean>(SIDEBAR_COLLAPSED_KEY).then((saved) => typeof saved === "boolean" && setCollapsedState(saved));
  }, []);
  const setCollapsed = (next: boolean) => {
    setCollapsedState(next);
    void saveJson(SIDEBAR_COLLAPSED_KEY, next);
  };

  if (collapsed) return <SidebarRail onExpand={() => setCollapsed(false)} />;

  return (
    // Above the panes beside it, so the tooltips of its buttons aren't painted over.
    <View style={{ width: 248, backgroundColor: colors.surface, zIndex: 30 }} className="border-r border-border">
      {/* Built like ScreenHeader (a 56px row, the border below it) so the two lines meet. */}
      <View className="border-b border-border">
        <View className="h-14 flex-row items-center gap-2.5 pl-5 pr-2">
          <View className="h-7 w-7 items-center justify-center rounded-lg bg-primary">
            <Mail size={15} color={colors.background} strokeWidth={2} />
          </View>
          <Text className="flex-1 font-semibold tracking-tight">OpenMail</Text>
          {lock.enabled ? <IconButton icon={Lock} size={16} label="Lock now" onPress={lock.lock} /> : null}
          <IconButton icon={PanelLeftClose} size={16} label="Collapse sidebar" onPress={() => setCollapsed(true)} />
        </View>
      </View>
      <MailboxNav />
    </View>
  );
}

/** The collapsed sidebar: expand, write, then the app's sections as icons. */
function SidebarRail({ onExpand }: { onExpand: () => void }) {
  const colors = useColors();
  const lock = useLock();
  const pathname = usePathname();
  const go = (path: "/" | "/scheduled" | "/settings" | "/calendar" | "/contacts") => router.navigate(path);
  return (
    // Above the panes beside it: the tooltips hang over the message list.
    <View style={{ width: 56, backgroundColor: colors.surface, zIndex: 30 }} className="items-center border-r border-border">
      <View className="w-full border-b border-border">
        <View className="h-14 items-center justify-center">
          <IconButton tooltipRight icon={PanelLeftOpen} size={16} label="Expand sidebar" onPress={onExpand} />
        </View>
      </View>
      <View className="flex-1 items-center gap-1 pt-3">
        <IconButton tooltipRight icon={PenSquare} label="New message" onPress={() => router.push("/compose")} />
        <View className="my-2 h-px w-6 bg-border" />
        <IconButton tooltipRight icon={Mail} label="Mail" active={pathname === "/" || pathname === "/message"} onPress={() => go("/")} />
        <IconButton tooltipRight icon={ContactIcon} label="Contacts" active={pathname === "/contacts"} onPress={() => go("/contacts")} />
        <IconButton
          tooltipRight
          icon={CalendarDays}
          label="Calendar"
          active={pathname === "/calendar" || pathname === "/event"}
          onPress={() => go("/calendar")}
        />
        <IconButton tooltipRight icon={Clock} label="Scheduled" active={pathname === "/scheduled"} onPress={() => go("/scheduled")} />
        {lock.enabled ? <IconButton tooltipRight icon={Lock} label="Lock now" onPress={lock.lock} /> : null}
      </View>
      {/* As tall as the sidebar's footer, so its line stays put when collapsing. */}
      <View className="h-12 w-full items-center justify-center border-t border-border">
        <IconButton tooltipRight icon={Settings} label="Settings" active={pathname === "/settings"} onPress={() => go("/settings")} />
      </View>
    </View>
  );
}

/** Web: the unread count on the browser's tab icon, checked by the service worker. */
function UnreadBadge() {
  useUnreadBadge();
  return null;
}

/** Desktop app: email links (mailto:) open a new message. */
function MailtoLinks() {
  useMailtoLinks();
  return null;
}

function Shell() {
  const { status } = useConnection();
  // A message's own window shows just the message: no sidebar.
  const isWide = useIsWide() && !isPopout;

  if (status === "loading") return <Loading label="Connecting…" />;
  if (status !== "connected") return <ConnectScreen />;

  return (
    <MailProvider>
      {isPopout ? null : <UnreadBadge />}
      {isPopout ? null : <MailtoLinks />}
      <LockProvider>
      <NotificationsProvider>
        <AiProvider>
        <FollowUpsProvider>
        <ContactsProvider>
        <DraftsProvider>
          {isWide ? (
            <View className="flex-1 flex-row bg-background">
              <Sidebar />
              <View className="flex-1">
                <Screens />
              </View>
            </View>
          ) : (
            <Screens />
          )}
          <MinimizedDrafts />
        </DraftsProvider>
        </ContactsProvider>
        </FollowUpsProvider>
        </AiProvider>
      </NotificationsProvider>
      <LockScreen />
      </LockProvider>
    </MailProvider>
  );
}

/** The app's root view, carrying the chosen main-panel background. */
function ThemedRoot({ children }: { children: ReactNode }) {
  const style = useSurfaceVars();
  return (
    <View className="flex-1 bg-background" style={style}>
      {children}
    </View>
  );
}

function ThemedStatusBar() {
  const { dark } = useColors();
  return <StatusBar style={dark ? "light" : "dark"} />;
}

export default function RootLayout() {
  // Web and desktop: no browser right-click menu over the app.
  useEffect(() => {
    if (Platform.OS !== "web") return;
    document.addEventListener("contextmenu", blockContextMenu);
    return () => document.removeEventListener("contextmenu", blockContextMenu);
  }, []);

  return (
    <SafeAreaProvider>
      <ThemeModeProvider>
        {(mode) => (
          <GluestackUIProvider mode={mode}>
            <ThemedStatusBar />
            <ConnectionProvider>
              <ConfirmProvider>
                <ThemedRoot>
                  <Shell />
                </ThemedRoot>
              </ConfirmProvider>
            </ConnectionProvider>
          </GluestackUIProvider>
        )}
      </ThemeModeProvider>
    </SafeAreaProvider>
  );
}
