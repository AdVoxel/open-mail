import { Languages } from "lucide-react-native";
import { IconButton } from "./kit";

export interface AiTranslateButtonProps {
  /** The language choice is showing. */
  open: boolean;
  busy: boolean;
  disabled?: boolean;
  onToggle: () => void;
  onClose: () => void;
  onTranslate: (language: string) => void;
}

/**
 * Compose's Translate button. Phones: it only opens the language bar, which
 * compose shows under the header (web/desktop: a menu under the button, see .web).
 */
export function AiTranslateButton({ open, busy, disabled, onToggle }: AiTranslateButtonProps) {
  return <IconButton icon={Languages} size={16} label="Translate (AI)" active={open || busy} onPress={onToggle} disabled={disabled} />;
}
