/**
 * Widget gallery — the visual reference for the reusables kit + color config.
 * Every widget we ship lives in src/components/ui; this screen shows them all
 * in one place so design decisions happen against the real components.
 *
 * The gallery itself is structural scaffold (default spacing, no visual
 * design) — actual app design is user-directed per screen.
 */
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Link } from 'expo-router';
import { ChevronDown, ChevronsUpDown, Sun, Moon, Plus, Info, TriangleAlert } from 'lucide-react-native';
import { Uniwind } from 'uniwind';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Progress } from '@/components/ui/progress';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Text } from '@/components/ui/text';
import { Toggle } from '@/components/ui/toggle';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ReaderSettingsDemo } from '@/components/reader-settings-sheet';
import { pageThemes, readerAccent, type PageThemeName } from '@/theme/colors';

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View className="gap-3 px-4 pt-8">
      <Text className="text-muted-foreground text-sm uppercase">{title}</Text>
      {children}
    </View>
  );
}

export default function Gallery() {
  const [dark, setDark] = useState(false);
  const [checked, setChecked] = useState(true);
  const [radio, setRadio] = useState('a');
  const [toggle, setToggle] = useState(false);
  const [toggleGroup, setToggleGroup] = useState('one');
  const [selected, setSelected] = useState('');
  const [input, setInput] = useState('');
  const [tab, setTab] = useState('reading');

  return (
    <ScrollView className="bg-background flex-1" contentContainerClassName="pb-16">
      <View className="flex-row items-center justify-between px-4 pt-12">
        <Text className="text-foreground text-2xl font-bold">Antimony · UI gallery</Text>
        <View className="flex-row items-center gap-2">
          <Icon as={dark ? Moon : Sun} className="text-foreground size-4" />
          <Switch
            checked={dark}
            onCheckedChange={(v: boolean) => {
              setDark(v);
              Uniwind.setTheme(v ? 'dark' : 'light');
            }}
          />
        </View>
      </View>
      <View className="px-4 pt-1 flex-row gap-4">
        <Link href="/" className="text-primary text-sm underline">
          reader →
        </Link>
        <Link href="/debug/epub" className="text-primary text-sm underline">
          epub debug screen →
        </Link>
      </View>

      <Section title="Typography">
        <Text className="text-foreground text-3xl font-bold">The quick brown fox</Text>
        <Text className="text-foreground text-xl font-semibold">Jumps over the lazy dog</Text>
        <Text className="text-foreground text-base">Body copy at base size, wrapped naturally.</Text>
        <Text className="text-muted-foreground text-sm">Muted caption copy, small size.</Text>
      </Section>

      <Section title="Buttons">
        <View className="flex-row flex-wrap gap-2">
          <Button><Text>Primary</Text></Button>
          <Button variant="secondary"><Text>Secondary</Text></Button>
          <Button variant="destructive"><Text>Destructive</Text></Button>
          <Button variant="outline"><Text>Outline</Text></Button>
          <Button variant="ghost"><Text>Ghost</Text></Button>
          <Button variant="link"><Text>Link</Text></Button>
        </View>
        <View className="flex-row flex-wrap gap-2">
          <Button size="sm"><Text>Small</Text></Button>
          <Button><Text>Default</Text></Button>
          <Button size="lg"><Text>Large</Text></Button>
          <Button size="icon"><Icon as={Plus} className="text-primary-foreground size-4" /></Button>
        </View>
      </Section>

      <Section title="Badges">
        <View className="flex-row flex-wrap gap-2">
          <Badge><Text>Default</Text></Badge>
          <Badge variant="secondary"><Text>Secondary</Text></Badge>
          <Badge variant="destructive"><Text>Destructive</Text></Badge>
          <Badge variant="outline"><Text>Outline</Text></Badge>
        </View>
      </Section>

      <Section title="Card">
        <Card>
          <CardHeader>
            <CardTitle>Book title</CardTitle>
            <CardDescription>Author · metadata line</CardDescription>
          </CardHeader>
          <CardContent>
            <Text>A card as the library would render one — title, author, progress.</Text>
          </CardContent>
          <CardFooter className="gap-2">
            <Button variant="outline" size="sm"><Text>Details</Text></Button>
            <Button size="sm"><Text>Read</Text></Button>
          </CardFooter>
        </Card>
      </Section>

      <Section title="Alerts">
        <Alert icon={Info}>
          <AlertTitle>Heads up</AlertTitle>
          <AlertDescription>Default alert with a title and description.</AlertDescription>
        </Alert>
        <Alert variant="destructive" icon={TriangleAlert}>
          <AlertTitle>Import failed</AlertTitle>
          <AlertDescription>The destructive variant for failures.</AlertDescription>
        </Alert>
      </Section>

      <Section title="Inputs">
        <View className="gap-1">
          <Label nativeID="gallery-input">Search your library</Label>
          <Input
            value={input}
            onChangeText={setInput}
            placeholder="placeholder"
            aria-labelledby="gallery-input"
          />
        </View>
      </Section>

      <Section title="Controls">
        <View className="flex-row items-center gap-2">
          <Switch checked={checked} onCheckedChange={setChecked} />
          <Checkbox checked={checked} onCheckedChange={setChecked} />
          <Toggle pressed={toggle} onPressedChange={setToggle}>
            <Text>toggle</Text>
          </Toggle>
        </View>
        <RadioGroup value={radio} onValueChange={setRadio}>
          {['a', 'b', 'c'].map((v) => (
            <View key={v} className="flex-row items-center gap-2">
              <RadioGroupItem value={v} />
              <Label>Radio {v}</Label>
            </View>
          ))}
        </RadioGroup>
        <ToggleGroup
          type="single"
          value={toggleGroup}
          onValueChange={(v: string | undefined) => setToggleGroup(v ?? 'one')}
        >
          <ToggleGroupItem value="one"><Text>One</Text></ToggleGroupItem>
          <ToggleGroupItem value="two"><Text>Two</Text></ToggleGroupItem>
          <ToggleGroupItem value="three"><Text>Three</Text></ToggleGroupItem>
        </ToggleGroup>
      </Section>

      <Section title="Progress">
        <Progress value={62} />
        <Text className="text-muted-foreground text-xs">value: 62</Text>
      </Section>

      <Section title="Tabs">
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList>
            <TabsTrigger value="reading"><Text>Reading</Text></TabsTrigger>
            <TabsTrigger value="library"><Text>Library</Text></TabsTrigger>
          </TabsList>
          <TabsContent value="reading"><Text>Tab content: reading.</Text></TabsContent>
          <TabsContent value="library"><Text>Tab content: library.</Text></TabsContent>
        </Tabs>
      </Section>

      <Section title="Select">
        <Select
          value={selected ? { value: selected, label: selected } : undefined}
          onValueChange={(o: { value: string; label: string } | undefined) => setSelected(o?.value ?? '')}
        >
          <SelectTrigger className="w-56">
            <SelectValue placeholder="Pick a theme" />
            <Icon as={ChevronsUpDown} className="text-muted-foreground size-4" />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectLabel>Page themes</SelectLabel>
              {Object.keys(pageThemes).map((name) => (
                <SelectItem key={name} value={name} label={name} />
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Section>

      <Section title="Dialog · Dropdown · Popover · Tooltip">
        <View className="flex-row flex-wrap gap-2">
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="outline"><Text>Dialog</Text></Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Confirm import</DialogTitle>
                <DialogDescription>
                  Dialog with actions in the footer.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <DialogClose asChild>
                  <Button variant="outline"><Text>Cancel</Text></Button>
                </DialogClose>
                <DialogClose asChild>
                  <Button><Text>Import</Text></Button>
                </DialogClose>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline">
                <Text>Dropdown</Text>
                <Icon as={ChevronDown} className="text-foreground size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="native:w-48">
              <DropdownMenuItem><Text>Sort by title</Text></DropdownMenuItem>
              <DropdownMenuItem><Text>Sort by author</Text></DropdownMenuItem>
              <DropdownMenuItem><Text>Sort by recent</Text></DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline"><Text>Popover</Text></Button>
            </PopoverTrigger>
            <PopoverContent>
              <Text>Popover content area.</Text>
            </PopoverContent>
          </Popover>
          <Tooltip>
            <TooltipTrigger asChild>
              <Text className="text-foreground underline">hover/tap for tooltip</Text>
            </TooltipTrigger>
            <TooltipContent>
              <Text>Tooltip text</Text>
            </TooltipContent>
          </Tooltip>
        </View>
      </Section>

      <Section title="Accordion">
        <Accordion type="single" collapsible>
          <AccordionItem value="a">
            <AccordionTrigger><Text>What is this app?</Text></AccordionTrigger>
            <AccordionContent>
              <Text>An ebook reader with AI assistance.</Text>
            </AccordionContent>
          </AccordionItem>
          <AccordionItem value="b">
            <AccordionTrigger><Text>Which formats?</Text></AccordionTrigger>
            <AccordionContent>
              <Text>EPUB first; others via the same BookMeta contract.</Text>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      </Section>

      <Section title="Avatar · Separator · Skeleton">
        <View className="flex-row items-center gap-2">
          <Avatar alt="fallback">
            <AvatarFallback><Text>LC</Text></AvatarFallback>
          </Avatar>
          <Separator orientation="vertical" className="h-8" />
          <Text className="text-muted-foreground text-sm">avatar + separator</Text>
        </View>
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
      </Section>

      <Section title="Bottom drawer · reader settings">
        <ReaderSettingsDemo />
      </Section>

      <Section title="Reading page themes (src/theme/config.json)">
        {(Object.keys(pageThemes) as PageThemeName[]).map((name) => {
          const t = pageThemes[name];
          return (
            <View key={name} className="flex-row items-center gap-3">
              <View
                className="h-14 w-24 flex-row items-center justify-center rounded-md"
                style={{ backgroundColor: t.background }}
              >
                <Text style={{ color: t.ink }}>Aa</Text>
                <Text style={{ color: t.link }}>a</Text>
                <Text style={{ color: readerAccent }}>·</Text>
              </View>
              <View className="gap-1">
                <Text className="text-foreground font-semibold">{name}</Text>
                <Text className="text-muted-foreground text-xs">
                  bg {t.background} · ink {t.ink} · accent {readerAccent}
                </Text>
                <View className="flex-row items-center gap-2">
                  <View className="h-3 w-3 rounded-full" style={{ backgroundColor: t.selection }} />
                  <Text className="text-muted-foreground text-xs">selection</Text>
                  <View className="h-3 w-3 rounded-full" style={{ backgroundColor: t.artTint }} />
                  <Text className="text-muted-foreground text-xs">art tint</Text>
                </View>
              </View>
            </View>
          );
        })}
      </Section>
    </ScrollView>
  );
}
