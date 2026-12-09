import "@/globals.css";
import { useEffect, type ReactNode } from "react";
import { Platform, View } from "react-native";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { Lock, Mail } from "lucide-react-native";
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

/** Wide screens (desktop, tablets): a fixed sidebar next to the screens. */
function Sidebar() {
  const colors = useColors();
  const lock = useLock();
  return (
    <View style={{ width: 248, backgroundColor: colors.surface }} className="border-r border-border">
      <View className="h-14 flex-row items-center gap-2.5 border-b border-border px-5">
        <View className="h-7 w-7 items-center justify-center rounded-lg bg-primary">
          <Mail size={15} color={colors.background} strokeWidth={2} />
        </View>
        <Text className="flex-1 font-semibold tracking-tight">Mail</Text>
        {lock.enabled ? <IconButton icon={Lock} size={16} label="Lock now" onPress={lock.lock} /> : null}
      </View>
      <MailboxNav />
    </View>
  );
}

/** Web: the unread count on the browser's tab icon, checked by the service worker. */
function UnreadBadge() {
  useUnreadBadge();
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
