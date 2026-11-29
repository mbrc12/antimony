import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BookOpen, ChartNoAxesColumn, Check, ChevronDown, Plus, Settings, Trash2 } from 'lucide-react-native';
import { useUniwind } from 'uniwind';
import { BookCover } from '@/components/book-cover';
import { Icon } from '@/components/ui/icon';
import { IconButton } from '@/components/ui/icon-button';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Switch } from '@/components/ui/switch';
import { Text } from '@/components/ui/text';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { errorDetail, useErrorDialog } from '@/components/error-dialog';
import type { BookCover as CoverData } from '@/reader/cover';
import { pageThemes, uiThemes } from '@/theme/colors';
import config from '@/theme/config.json';

/** A library entry ready to display; the caller owns loading and persistence. */
export type LibraryHomeBook = {
  id: string;
  title: string;
  author?: string;
  cover?: CoverData;
  percent?: number | null;
};

export type AppMode = 'light' | 'dark' | 'system';

export type AIProfileTemplate = 'openai' | 'opencode' | 'anthropic' | 'manual';
export type AIProfileSummary = { id: string; name: string; provider: string; baseUrl: string; model?: string; models?: string[]; template?: AIProfileTemplate; protocol?: AIProfileProtocol };
export type AIModelOption = { id: string; name?: string };
export type AIProfileProtocol = 'openai-responses' | 'openai-chat-completions' | 'anthropic-messages';
export type AIProfileInput = { name?: string; template: AIProfileTemplate; apiKey?: string; baseUrl?: string; model?: string; protocol?: AIProfileProtocol };

export type LibraryHomeProps = {
  books: LibraryHomeBook[];
  onAddBook: () => void;
  onOpenBook: (book: LibraryHomeBook) => void;
  onDeleteBooks: (ids: string[]) => Promise<boolean>;
  onClearReadingData: () => Promise<boolean>;
  appMode?: AppMode;
  onAppModeChange?: (mode: AppMode) => void;
  disableAI?: boolean;
  onDisableAIChange?: (disabled: boolean) => void;
  loading?: boolean;
  aiProfiles?: AIProfileSummary[];
  activeAIProfileId?: string;
  onAddAIProfile?: (profile: AIProfileInput) => Promise<void>;
  onEditAIProfile?: (profileId: string, patch: AIProfileInput) => Promise<void>;
  onRemoveAIProfile?: (profileId: string) => Promise<void>;
  onSelectAIProfile?: (profileId: string) => Promise<void>;
  onFetchAIModels?: (profileId: string) => Promise<AIModelOption[]>;
  onSelectAIModel?: (profileId: string, modelId: string) => Promise<void>;
};

type HomeTab = 'library' | 'statistics' | 'settings';
const coverRadius = config.readerControls.coverRadius;
const horizontalPadding = 20;
const gridGap = 16;
const columnCount = 3;

export function LibraryHome({
  books,
  onAddBook,
  onOpenBook,
  onDeleteBooks,
  onClearReadingData,
  appMode = 'system',
  onAppModeChange,
  disableAI = false,
  onDisableAIChange,
  loading = false,
  aiProfiles = [], activeAIProfileId,
  onAddAIProfile, onEditAIProfile, onRemoveAIProfile, onSelectAIProfile, onFetchAIModels, onSelectAIModel,
}: LibraryHomeProps) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [tab, setTab] = useState<HomeTab>('library');
  const [deleteMode, setDeleteMode] = useState(false);
  const [selectedBooks, setSelectedBooks] = useState<Set<string>>(() => new Set());
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmClearReadingData, setConfirmClearReadingData] = useState(false);
  const [clearingReadingData, setClearingReadingData] = useState(false);
  const [profileDialog, setProfileDialog] = useState(false);
  const [profileStep, setProfileStep] = useState<'template' | 'details'>('template');
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [profileProtocol, setProfileProtocol] = useState<AIProfileProtocol>('openai-responses');
  const [profileToDelete, setProfileToDelete] = useState<AIProfileSummary | null>(null);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [profileModelsVersion, setProfileModelsVersion] = useState(0);
  const modelsRequestId = useRef(0);
  const [profileTemplate, setProfileTemplate] = useState<AIProfileTemplate>('openai');
  const [profileName, setProfileName] = useState('');
  const [profileUrl, setProfileUrl] = useState('');
  const [profileKey, setProfileKey] = useState('');
  const [profileModel, setProfileModel] = useState('');
  const [profileBusy, setProfileBusy] = useState(false);
  const showError = useErrorDialog();
  useEffect(() => {
    if (tab !== 'settings') return;
    if (!activeAIProfileId) return;
    let current = true;
    const requestId = ++modelsRequestId.current;
    setModelsLoading(true);
    void Promise.resolve(onFetchAIModels?.(activeAIProfileId)).catch((error) => {
      if (current && requestId === modelsRequestId.current) showError({ title: 'Could not fetch models', message: errorDetail(error) });
    }).finally(() => { if (current && requestId === modelsRequestId.current) setModelsLoading(false); });
    return () => {
      current = false;
      if (requestId === modelsRequestId.current) {
        modelsRequestId.current += 1;
        setModelsLoading(false);
      }
    };
  }, [tab, activeAIProfileId, onFetchAIModels, profileModelsVersion, showError]);
  const { theme: appTheme } = useUniwind();
  const coverWidth = Math.max(
    1,
    (width - horizontalPadding * 2 - gridGap * (columnCount - 1)) / columnCount,
  );
  const coverHeight = coverWidth * 1.5;
  const activeTitle = {
    library: 'Library',
    statistics: 'Statistics',
    settings: 'Settings',
  }[tab];
  const settingsTheme = pageThemes[appTheme === 'dark' ? 'paper-dark' : 'paper-light'];
  const palette = settingsTheme;
  const placeholderColor = palette.switchOff;

  const clearProfileForm = () => {
    setEditingProfileId(null); setProfileName(''); setProfileUrl(''); setProfileKey(''); setProfileModel('');
    setProfileProtocol('openai-responses'); setProfileTemplate('openai');
  };
  const openEditProfile = (profile: AIProfileSummary) => {
    clearProfileForm();
    setEditingProfileId(profile.id);
    setProfileName(profile.name);
    setProfileUrl(profile.baseUrl);
    setProfileModel(profile.model ?? '');
    setProfileTemplate(profile.template ?? 'manual');
    setProfileProtocol(profile.protocol ?? 'openai-responses');
    setProfileStep('details');
    setProfileDialog(true);
  };
  const toggleBook = (id: string) => setSelectedBooks((previous) => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });

  const toggleDeleteMode = () => {
    if (!deleteMode) {
      setDeleteMode(true);
      return;
    }
    if (selectedBooks.size === 0) {
      setDeleteMode(false);
      return;
    }
    setConfirmDelete(true);
  };

  const deleteSelectedBooks = async () => {
    setConfirmDelete(false);
    setDeleting(true);
    try {
      const deleted = await onDeleteBooks([...selectedBooks]);
      setSelectedBooks(new Set());
      if (deleted) setDeleteMode(false);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <View className="bg-background flex-1">
      <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
        <View style={styles.headerRow}>
          <Text accessibilityRole="header" className="text-foreground" style={styles.headerTitle}>{activeTitle}</Text>
          {tab === 'library' && (
            <View style={styles.headerActions}>
              <View style={[styles.addButton, { backgroundColor: palette.toolbarFill, borderColor: palette.toolbarBorder }]}>
                <IconButton icon={Trash2} label={deleteMode ? `Delete ${selectedBooks.size} selected books` : 'Select books to delete'}
                  onPress={toggleDeleteMode} color={deleteMode ? uiThemes[appTheme === 'dark' ? 'dark' : 'light'].destructive : palette.ink} disabled={deleting}
                  pressedColor={palette.pressed} feedbackRadius={22} strokeWidth={config.readerControls.toolbarIconStrokeWidth} />
              </View>
              <View style={[styles.addButton, { backgroundColor: palette.toolbarFill, borderColor: palette.toolbarBorder }]}>
                <IconButton icon={Plus} label="Add book" onPress={onAddBook} color={palette.ink} disabled={deleteMode || deleting}
                  pressedColor={palette.pressed} feedbackRadius={22} strokeWidth={config.readerControls.toolbarIconStrokeWidth} />
              </View>
            </View>
          )}
        </View>
      </View>

      <ScrollView
          className="flex-1"
          style={tab === 'library' ? undefined : styles.hiddenTab}
          pointerEvents={tab === 'library' ? 'auto' : 'none'}
          accessibilityElementsHidden={tab !== 'library'}
          importantForAccessibility={tab === 'library' ? 'auto' : 'no-hide-descendants'}
          contentContainerStyle={[styles.libraryContent, { paddingBottom: insets.bottom + 24 }]}
          showsVerticalScrollIndicator={false}
        >
          {deleteMode && (
            <Text className="text-muted-foreground mb-3 text-sm">
              Select books, then tap delete again. Tap delete with none selected to cancel.
            </Text>
          )}
          {loading && (
            <View style={styles.statusRow} accessibilityRole="progressbar">
              <ActivityIndicator />
              <Text className="text-muted-foreground text-sm">Loading your library…</Text>
            </View>
          )}
          {!loading && books.length === 0 ? (
            <View style={styles.emptyState}>
              <Text variant="h4" className="text-foreground text-center">Your library is empty</Text>
              <Text className="text-muted-foreground mt-2 text-center text-sm">
                Add an EPUB to see it here.
              </Text>
            </View>
          ) : (
            <View style={styles.grid}>
              {books.map((book) => (
                <Pressable
                  key={book.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${deleteMode ? 'Select' : 'Open'} ${book.title}${book.author ? ` by ${book.author}` : ''}`}
                  accessibilityState={{ selected: deleteMode && selectedBooks.has(book.id), disabled: deleting }}
                  disabled={deleting}
                  onPress={() => deleteMode ? toggleBook(book.id) : onOpenBook(book)}
                  style={({ pressed }) => [{ width: coverWidth }, pressed && styles.bookPressed]}
                >
                  <View style={[styles.coverFrame, { width: coverWidth, height: coverHeight }]}>
                    <BookCover
                      cover={book.cover}
                      width={coverWidth}
                      height={coverHeight}
                      placeholderColor={placeholderColor}
                      radius={coverRadius}
                    />
                    {!book.cover && (
                      <View style={styles.fallbackTitle}>
                        <Text numberOfLines={5} style={{ color: palette.ink, textAlign: 'center' }}>{book.title}</Text>
                      </View>
                    )}
                    {deleteMode && (
                      <View style={[styles.selectionMark, { backgroundColor: selectedBooks.has(book.id) ? palette.ink : palette.toolbarFill, borderColor: palette.ink }]}>
                        {selectedBooks.has(book.id) && <Icon as={Check} color={palette.toolbarFill} size={16} strokeWidth={2.75} />}
                      </View>
                    )}
                  </View>
                  <Text numberOfLines={2} className="text-foreground mt-2 text-sm font-medium">
                    {book.title}
                  </Text>
                  <Text className="text-muted-foreground mt-1 text-xs">
                    {book.percent == null ? 'Progress unavailable' : `${Math.round(book.percent)}% read`}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}
        </ScrollView>
      {tab === 'statistics' ? (
        <View style={styles.unavailable}>
          <Text className="text-muted-foreground text-center text-sm">
            Reading statistics are not available yet.
          </Text>
        </View>
      ) : tab === 'settings' ? (
        <ScrollView
          className="flex-1"
          contentContainerStyle={[styles.settingsContent, { paddingBottom: insets.bottom + 24 }]}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.settingRow}>
              <Text style={{ color: settingsTheme.ink }}>App appearance</Text>
              <DropdownMenu>
                <DropdownMenuTrigger accessibilityLabel={`App appearance: ${appMode}`} style={styles.dropdownRow}>
                  <Text style={{ color: settingsTheme.ink }}>{appMode === 'system' ? 'System' : appMode === 'light' ? 'Light' : 'Dark'}</Text>
                  <Icon as={ChevronDown} color={settingsTheme.ink} size={18} />
                </DropdownMenuTrigger>
                <DropdownMenuContent side="bottom" sideOffset={4} align="end"
                  style={{ backgroundColor: settingsTheme.background, borderColor: settingsTheme.border }}>
                  {(['light', 'dark', 'system'] as const).map((mode) => (
                    <DropdownMenuItem key={mode} unstyled textValue={mode} accessibilityState={{ selected: appMode === mode }}
                      onPress={() => onAppModeChange?.(mode)} style={styles.dropdownRow}>
                      <Text style={{ color: settingsTheme.ink }}>{mode === 'system' ? 'System' : mode === 'light' ? 'Light' : 'Dark'}</Text>
                      {appMode === mode && <Icon as={Check} color={settingsTheme.ink} size={18} />}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
          </View>
          <Separator style={{ backgroundColor: settingsTheme.border }} />
          <View style={styles.aiHeadingRow}>
            <Text accessibilityRole="header" style={{ color: settingsTheme.ink, fontWeight: '600' }}>Model configuration</Text>
            <IconButton icon={Plus} label="Add AI profile" color={settingsTheme.ink} pressedColor={settingsTheme.pressed}
              onPress={() => { clearProfileForm(); setProfileStep('template'); setProfileDialog(true); }} />
          </View>
          {aiProfiles.length === 0 ? <Text className="text-muted-foreground text-sm">No model configurations yet.</Text> : aiProfiles.map((profile) => (
            <View key={profile.id} style={[styles.profileCard, { borderColor: settingsTheme.border }] }>
              <View style={{ flex: 1, gap: 3 }}>
                <Text style={{ color: settingsTheme.ink, fontWeight: '500' }}>{profile.name}</Text>
                <Text className="text-muted-foreground text-xs">{profile.provider} · {profile.baseUrl}</Text>
              </View>
              <IconButton icon={Settings} label={`Edit ${profile.name}`} color={settingsTheme.ink} pressedColor={settingsTheme.pressed}
                onPress={() => openEditProfile(profile)} />
              <IconButton icon={Trash2} label={`Remove ${profile.name}`} color={settingsTheme.ink} pressedColor={settingsTheme.pressed}
                onPress={() => setProfileToDelete(profile)} />
            </View>
          ))}
          {aiProfiles.length > 0 && <View style={styles.settingRow}>
            <Text style={{ color: settingsTheme.ink }}>Active profile</Text>
            <DropdownMenu>
              <DropdownMenuTrigger accessibilityLabel="Choose AI profile" style={styles.dropdownRow}>
                <Text style={{ color: settingsTheme.ink }}>{aiProfiles.find((p) => p.id === activeAIProfileId)?.name ?? 'Choose'}</Text>
                <Icon as={ChevronDown} color={settingsTheme.ink} size={18} />
              </DropdownMenuTrigger>
              <DropdownMenuContent side="bottom" sideOffset={4} align="end" style={{ backgroundColor: settingsTheme.background, borderColor: settingsTheme.border }}>
                {aiProfiles.map((profile) => <DropdownMenuItem key={profile.id} unstyled textValue={profile.name}
                  onPress={() => { void Promise.resolve(onSelectAIProfile?.(profile.id)).catch((error) => showError({ title: 'Could not select profile', message: errorDetail(error) })); }} style={styles.dropdownRow}>
                  <Text style={{ color: settingsTheme.ink }}>{profile.name}</Text>{profile.id === activeAIProfileId && <Icon as={Check} color={settingsTheme.ink} size={18} />}
                </DropdownMenuItem>)}
              </DropdownMenuContent>
            </DropdownMenu>
          </View>}
          {activeAIProfileId && <View style={styles.settingRow}>
            <Text style={{ color: settingsTheme.ink }}>Model</Text>
            <DropdownMenu>
              <DropdownMenuTrigger accessibilityLabel="Choose AI model" style={styles.dropdownRow}>
                <Text numberOfLines={1} style={{ color: settingsTheme.ink, maxWidth: 180 }}>{modelsLoading ? 'Loading…' : (aiProfiles.find((profile) => profile.id === activeAIProfileId)?.model || 'Choose model')}</Text>
                <Icon as={ChevronDown} color={settingsTheme.ink} size={18} />
              </DropdownMenuTrigger>
              <DropdownMenuContent side="bottom" sideOffset={4} align="end" style={{ backgroundColor: settingsTheme.background, borderColor: settingsTheme.border }}>
                <DropdownMenuItem unstyled textValue="Refresh models" onPress={() => { const requestId = ++modelsRequestId.current; setModelsLoading(true); void Promise.resolve(onFetchAIModels?.(activeAIProfileId)).catch((error) => { if (requestId === modelsRequestId.current) showError({ title: 'Could not fetch models', message: errorDetail(error) }); }).finally(() => { if (requestId === modelsRequestId.current) setModelsLoading(false); }); }}  style={styles.dropdownRow}><Text style={{ color: settingsTheme.ink }}>{modelsLoading ? 'Loading…' : 'Refresh models'}</Text></DropdownMenuItem>
                {(aiProfiles.find((profile) => profile.id === activeAIProfileId)?.models ?? []).map((model) => <DropdownMenuItem key={model} unstyled textValue={model} onPress={() => { void Promise.resolve(onSelectAIModel?.(activeAIProfileId, model)).catch((error) => showError({ title: 'Could not select model', message: errorDetail(error) })); }} style={styles.dropdownRow}>
                  <Text style={{ color: settingsTheme.ink }}>{model}</Text>
                </DropdownMenuItem>)}
              </DropdownMenuContent>
            </DropdownMenu>
          </View>}
          <View style={styles.settingRow}>
              <Text style={{ color: settingsTheme.ink }}>Disable AI</Text>
              <Switch accessibilityLabel="Disable AI" checked={disableAI} onCheckedChange={(value) => onDisableAIChange?.(value)}
                palette={{ on: settingsTheme.ink, off: settingsTheme.switchOff, thumb: settingsTheme.switchThumb }}
                metrics={config.readerControls.switch} />
          </View>
          <Button variant="destructive" disabled={clearingReadingData} onPress={() => setConfirmClearReadingData(true)}>
            <Text>Clear reading data</Text>
          </Button>
        </ScrollView>
      ) : null}

      <Dialog open={profileDialog} onOpenChange={(open) => { if (!profileBusy) { setProfileDialog(open); if (!open) clearProfileForm(); } }}>
        <DialogContent>
          <DialogTitle>{profileStep === 'template' ? 'Add AI profile' : editingProfileId ? 'Edit AI profile' : profileTemplate === 'manual' ? 'Manual configuration' : `Configure ${profileTemplateLabel(profileTemplate)}`}</DialogTitle>
          {profileStep === 'template' ? <DropdownMenu>
            <DropdownMenuTrigger accessibilityLabel="Choose provider" style={styles.dropdownRow}>
              <Text style={{ color: settingsTheme.ink }}>{profileTemplateLabel(profileTemplate)}</Text>
              <Icon as={ChevronDown} color={settingsTheme.ink} size={18} />
            </DropdownMenuTrigger>
            <DropdownMenuContent side="bottom" sideOffset={4} align="start" style={{ backgroundColor: settingsTheme.background, borderColor: settingsTheme.border }}>
              {(['openai', 'opencode', 'anthropic', 'manual'] as const).map((template) => <DropdownMenuItem key={template} unstyled textValue={profileTemplateLabel(template)} accessibilityState={{ selected: profileTemplate === template }} onPress={() => setProfileTemplate(template)} style={styles.dropdownRow}><Text style={{ color: settingsTheme.ink }}>{profileTemplateLabel(template)}</Text>{profileTemplate === template && <Icon as={Check} color={settingsTheme.ink} size={18} />}</DropdownMenuItem>)}
            </DropdownMenuContent>
          </DropdownMenu> : <View style={{ gap: 10 }}>
            {profileTemplate === 'manual' ? <>
              <Input accessibilityLabel="Profile name" placeholder="Profile name (optional)" value={profileName} onChangeText={setProfileName} />
              <Input accessibilityLabel="Base URL" placeholder="Base URL" autoCapitalize="none" keyboardType="url" value={profileUrl} onChangeText={setProfileUrl} />
              <View style={{ gap: 4 }}><Text style={{ color: settingsTheme.ink }}>API protocol</Text>
                <DropdownMenu><DropdownMenuTrigger accessibilityLabel="Choose API protocol" style={styles.dropdownRow}><Text style={{ color: settingsTheme.ink }}>{protocolLabel(profileProtocol)}</Text><Icon as={ChevronDown} color={settingsTheme.ink} size={18} /></DropdownMenuTrigger>
                  <DropdownMenuContent side="bottom" sideOffset={4} align="start" style={{ backgroundColor: settingsTheme.background, borderColor: settingsTheme.border }}>
                    {(['openai-responses', 'openai-chat-completions', 'anthropic-messages'] as const).map((protocol) => <DropdownMenuItem key={protocol} unstyled textValue={protocolLabel(protocol)} onPress={() => setProfileProtocol(protocol)} style={styles.dropdownRow}><Text style={{ color: settingsTheme.ink }}>{protocolLabel(protocol)}</Text></DropdownMenuItem>)}
                  </DropdownMenuContent>
                </DropdownMenu>
              </View>
              <Input accessibilityLabel="API key" placeholder={editingProfileId ? 'API key (leave blank to keep current)' : 'API key'} secureTextEntry autoCapitalize="none" value={profileKey} onChangeText={setProfileKey} />
              <Input accessibilityLabel="Model ID" placeholder="Model ID (optional)" autoCapitalize="none" value={profileModel} onChangeText={setProfileModel} />
            </> : <Input accessibilityLabel="API key" placeholder={editingProfileId ? 'API key (leave blank to keep current)' : 'API key'} secureTextEntry autoCapitalize="none" value={profileKey} onChangeText={setProfileKey} />}
          </View>}
          <DialogFooter>
            <Button variant="outline" disabled={profileBusy} onPress={() => { if (profileStep === 'details' && !editingProfileId) setProfileStep('template'); else { setProfileDialog(false); clearProfileForm(); } }}><Text>{profileStep === 'details' && !editingProfileId ? 'Back' : 'Cancel'}</Text></Button>
            {profileStep === 'template' ? <Button onPress={() => setProfileStep('details')}><Text>Next</Text></Button> : <Button disabled={profileBusy || (profileTemplate === 'manual' ? !profileUrl.trim() || (!editingProfileId && !profileKey.trim()) : !editingProfileId && !profileKey.trim())} onPress={() => {
              const templateName = profileTemplate === 'openai' ? 'OpenAI' : profileTemplate === 'opencode' ? 'OpenCode' : profileTemplate === 'anthropic' ? 'Anthropic' : undefined;
              const input: AIProfileInput = { name: profileTemplate === 'manual' ? profileName.trim() || undefined : templateName, template: profileTemplate, apiKey: profileKey || undefined, baseUrl: profileTemplate === 'manual' ? profileUrl.trim() : undefined, model: profileTemplate === 'manual' ? profileModel.trim() || undefined : undefined, protocol: profileTemplate === 'manual' ? profileProtocol : undefined };
              setProfileBusy(true);
              const save = editingProfileId ? onEditAIProfile?.(editingProfileId, input) : onAddAIProfile?.(input);
              void Promise.resolve(save).then(() => {
                if (editingProfileId && editingProfileId === activeAIProfileId) {
                  modelsRequestId.current += 1;
                  setProfileModelsVersion((version) => version + 1);
                }
                setProfileDialog(false);
                clearProfileForm();
              }).catch((error) => showError({ title: `Could not ${editingProfileId ? 'update' : 'add'} profile`, message: errorDetail(error) })).finally(() => setProfileBusy(false));
            }}><Text>{profileBusy ? 'Saving…' : editingProfileId ? 'Save changes' : 'Save profile'}</Text></Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={profileToDelete !== null} onOpenChange={(open) => { if (!open) setProfileToDelete(null); }}>
        <DialogContent>
          <DialogTitle>Remove AI profile?</DialogTitle>
          <DialogDescription>Remove {profileToDelete?.name ?? 'this profile'} from Antimony?</DialogDescription>
          <DialogFooter>
            <Button variant="outline" onPress={() => setProfileToDelete(null)}><Text>Cancel</Text></Button>
            <Button variant="destructive" onPress={() => { const profile = profileToDelete; setProfileToDelete(null); if (profile) void Promise.resolve(onRemoveAIProfile?.(profile.id)).catch((error) => showError({ title: 'Could not remove profile', message: errorDetail(error) })); }}><Text>Remove</Text></Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmClearReadingData} onOpenChange={(open) => { if (!clearingReadingData) setConfirmClearReadingData(open); }}>
        <DialogContent>
          <DialogTitle>Clear reading data?</DialogTitle>
          <DialogDescription>
            Delete saved reading positions and progress percentages for all books? Imported books, settings, and AI data will not be changed.
          </DialogDescription>
          <DialogFooter>
            <Button variant="outline" disabled={clearingReadingData} onPress={() => setConfirmClearReadingData(false)}><Text>Cancel</Text></Button>
            <Button variant="destructive" disabled={clearingReadingData} onPress={() => {
              setConfirmClearReadingData(false);
              setClearingReadingData(true);
              void onClearReadingData().finally(() => setClearingReadingData(false));
            }}><Text>Clear data</Text></Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent>
          <DialogTitle>Delete {selectedBooks.size === 1 ? 'book' : 'books'}?</DialogTitle>
          <DialogDescription>
            Remove {selectedBooks.size === 1 ? 'this book' : `these ${selectedBooks.size} books`} and saved reading progress from Antimony? The original files will stay in Files.
          </DialogDescription>
          <DialogFooter>
            <Button variant="outline" onPress={() => setConfirmDelete(false)}><Text>Cancel</Text></Button>
            <Button variant="destructive" onPress={() => { void deleteSelectedBooks(); }}><Text>Delete</Text></Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <View
        className="border-border bg-background"
        style={[styles.tabBar, { paddingBottom: Math.max(insets.bottom, 10) }]}
        accessibilityRole="tablist"
      >
        <TabButton label="Library" icon={BookOpen} active={tab === 'library'} onPress={() => setTab('library')} />
        <TabButton label="Statistics" icon={ChartNoAxesColumn} active={tab === 'statistics'} onPress={() => setTab('statistics')} />
        <TabButton label="Settings" icon={Settings} active={tab === 'settings'} onPress={() => setTab('settings')} />
      </View>
    </View>
  );
}

function profileTemplateLabel(template: AIProfileTemplate): string {
  switch (template) {
    case 'openai': return 'OpenAI';
    case 'opencode': return 'OpenCode';
    case 'anthropic': return 'Anthropic';
    case 'manual': return 'Manual';
  }
}

function protocolLabel(protocol: AIProfileProtocol): string {
  switch (protocol) {
    case 'openai-responses': return 'OpenAI Responses';
    case 'openai-chat-completions': return 'OpenAI Chat Completions';
    case 'anthropic-messages': return 'Anthropic Messages';
  }
}

function TabButton({
  label,
  icon,
  active,
  onPress,
}: {
  label: string;
  icon: typeof BookOpen;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => [styles.tab, pressed && styles.tabPressed]}
    >
      <Icon
        as={icon}
        size={20}
        className={active ? 'text-foreground' : 'text-muted-foreground'}
      />
      <Text className={`text-xs ${active ? 'text-foreground font-medium' : 'text-muted-foreground'}`}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hiddenTab: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, opacity: 0 },
  header: {
    paddingHorizontal: horizontalPadding,
    paddingBottom: 12,
  },
  headerRow: {
    minHeight: config.home.headerRowHeight,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerTitle: { fontSize: config.home.headerFontSize, lineHeight: config.home.headerLineHeight, fontWeight: '600' },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  selectionMark: { position: 'absolute', right: 6, top: 6, width: 24, height: 24, borderRadius: 12, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  addButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: config.readerControls.toolbarOutlineWidth,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fallbackTitle: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, alignItems: 'center', justifyContent: 'center', padding: 8 },
  libraryContent: { paddingHorizontal: horizontalPadding, paddingTop: 12 },
  settingsContent: { paddingHorizontal: horizontalPadding, paddingTop: 12, gap: 16 },
  aiHeadingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  profileCard: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, paddingHorizontal: 10 },
  settingRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16 },
  dropdownRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 8, borderRadius: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', columnGap: gridGap, rowGap: 24 },
  bookPressed: { opacity: 0.75 },
  coverFrame: { overflow: 'hidden', borderRadius: coverRadius },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 },
  emptyState: { alignItems: 'center', justifyContent: 'center', paddingVertical: 48 },
  unavailable: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  tabBar: {
    minHeight: 64,
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 8,
  },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4, minHeight: 48 },
  tabPressed: { opacity: 0.7 },
});
