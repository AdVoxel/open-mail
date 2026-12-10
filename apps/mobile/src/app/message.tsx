import { router, useLocalSearchParams } from "expo-router";
import { Reader } from "@/src/components/Reader";
import { ReaderPane } from "@/src/components/ReaderPane";
import { isPopout } from "@/src/lib/popout";

function back() {
  if (router.canGoBack()) router.back();
  else if (isPopout) window.close();
  else router.replace("/");
}

/** Full-screen reader on phones, and the message's own window on web and desktop. */
export default function MessageScreen() {
  const { accountId, folder, uid } = useLocalSearchParams<{ accountId: string; folder: string; uid: string }>();
  return (
    <ReaderPane>
    <Reader
      accountId={accountId}
      folder={folder || "INBOX"}
      uid={Number(uid)}
      // Its own window has nothing to go back to; archived or deleted, the window closes.
      onBack={isPopout ? undefined : back}
      onClosed={back}
    />
    </ReaderPane>
  );
}
