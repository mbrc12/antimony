import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { TriangleAlert } from 'lucide-react-native';
import { useUniwind } from 'uniwind';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { uiThemes } from '@/theme/colors';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Text } from '@/components/ui/text';

type ErrorNotice = { title: string; message: string; onDismiss?: () => void };
type ShowError = (notice: ErrorNotice) => void;
const ErrorContext = createContext<ShowError | null>(null);

/** Turn an exception into a useful detail without replacing the action-specific message. */
export function errorDetail(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (typeof error === 'string' && error.trim()) return error;
  return 'An unexpected error occurred.';
}

export function ErrorDialogProvider({ children }: { children: ReactNode }) {
  const [notice, setNotice] = useState<ErrorNotice | null>(null);
  const { theme } = useUniwind();
  const errorColor = uiThemes[theme === 'dark' ? 'dark' : 'light'].destructive;
  const showError = useCallback<ShowError>((next) => setNotice(next), []);
  const dismiss = () => {
    const callback = notice?.onDismiss;
    setNotice(null);
    callback?.();
  };

  return <ErrorContext.Provider value={showError}>
    {children}
    <Dialog open={notice !== null} onOpenChange={(open) => { if (!open) dismiss(); }}>
      <DialogContent style={{ borderColor: errorColor }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: 24 }}>
          <Icon as={TriangleAlert} color={errorColor} size={20} />
          <DialogTitle style={{ color: errorColor, flexShrink: 1 }}>{notice?.title ?? 'Error'}</DialogTitle>
        </View>
        <DialogDescription>{notice?.message ?? ''}</DialogDescription>
        <DialogFooter><Button onPress={dismiss}><Text>OK</Text></Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </ErrorContext.Provider>;
}

export function useErrorDialog(): ShowError {
  const showError = useContext(ErrorContext);
  if (!showError) throw new Error('ErrorDialogProvider is missing');
  return showError;
}
