"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Checkbox } from "@/components/ui/checkbox";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import NextImage from "next/image";
import {
  Loader2,
  Plus,
  Trash2,
  CheckCircle2,
  Upload,
  ListTodo,
  AlertTriangle,
  ExternalLink,
  MoveUp,
  MoveDown,
} from "lucide-react";

type Source = { name: string; url?: string; note?: string };
export type Suggestion = {
  id: string;
  title: string;
  rationale: string;
  category: string;
  priority: "High" | "Medium" | "Low";
  sources: Source[];
  checklist: string[];
};

type TodoItem = {
  id: string;
  title: string;
  done: boolean;
  priority: "High" | "Medium" | "Low";
  notes?: string;
  checklist?: string[];
  sources?: Source[];
};

type ApiResponse =
  | { suggestions: Suggestion[]; mode: "ai" | "demo"; error?: undefined }
  | { suggestions: Suggestion[]; mode: "demo"; error?: string };

function useLocalStorage<T>(key: string, initialValue: T) {
  const [value, setValue] = useState<T>(() => {
    if (typeof window === "undefined") return initialValue;
    try {
      const item = window.localStorage.getItem(key);
      return item ? (JSON.parse(item) as T) : initialValue;
    } catch {
      return initialValue;
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {}
  }, [key, value]);
  return [value, setValue] as const;
}

async function compressImageToDataUrl(
  file: File,
  maxW = 1280,
  maxH = 1280,
  quality = 0.8
): Promise<string> {
  const img = new window.Image();
  img.crossOrigin = "anonymous";
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = (e) => reject(e);
    reader.readAsDataURL(file);
  });
  img.src = dataUrl;
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = (e: unknown) => reject(e);
  });
  const { width, height } = img;
  let targetW = width;
  let targetH = height;
  if (width > maxW || height > maxH) {
    const ratio = Math.min(maxW / width, maxH / height);
    targetW = Math.round(width * ratio);
    targetH = Math.round(height * ratio);
  }
  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return dataUrl;
  ctx.drawImage(img, 0, 0, targetW, targetH);
  return canvas.toDataURL("image/jpeg", quality);
}

function PriorityBadge({ priority }: { priority: "High" | "Medium" | "Low" }) {
  const styles =
    priority === "High"
      ? "bg-red-100 text-red-700 border-red-200"
      : priority === "Medium"
      ? "bg-amber-100 text-amber-700 border-amber-200"
      : "bg-emerald-100 text-emerald-700 border-emerald-200";
  return (
    <Badge variant="secondary" className={cn("border", styles)}>
      {priority}
    </Badge>
  );
}

export default function Page() {
  const { toast } = useToast();
  const [description, setDescription] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [envMode, setEnvMode] = useState<"unknown" | "ai" | "demo">("unknown");
  const [todos, setTodos] = useLocalStorage<TodoItem[]>("bsci_todos", []);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Probe API to see mode
    const check = async () => {
      try {
        const res = await fetch("/api/analyze", { method: "OPTIONS" });
        const meta = (await res.json()) as { mode: "ai" | "demo" };
        setEnvMode(meta.mode);
      } catch {
        setEnvMode("demo");
      }
    };
    check();
  }, []);

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      const arr = Array.from(files);
      const compressed = await Promise.all(
        arr.map((f) => compressImageToDataUrl(f))
      );
      setImages((prev) => [...prev, ...compressed]);
    } catch (e) {
      toast({
        title: "Image upload failed",
        description: "Please try smaller images or a different file.",
        variant: "destructive",
      });
    } finally {
      setUploading(false);
    }
  };

  const removeImage = (idx: number) => {
    setImages((prev) => prev.filter((_, i) => i !== idx));
  };

  const analyze = async () => {
    if (!description.trim() && images.length === 0) {
      toast({
        title: "Add project context",
        description: "Provide a brief description and/or at least one image.",
        variant: "destructive",
      });
      return;
    }
    setAnalyzing(true);
    try {
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ description, images }),
      });
      const data = (await res.json()) as ApiResponse;
      if ("error" in data && data.error) {
        toast({
          title: "AI unavailable",
          description: data.error,
          variant: "destructive",
        });
      }
      setEnvMode(data.mode);
      setSuggestions(data.suggestions);
      if (data.mode === "demo") {
        toast({
          title: "Demo mode",
          description:
            "Using heuristic suggestions because no AI key is configured.",
        });
      }
    } catch (e) {
      toast({
        title: "Analysis failed",
        description: "Please try again.",
        variant: "destructive",
      });
    } finally {
      setAnalyzing(false);
    }
  };

  const addToTodo = (s: Suggestion) => {
    setTodos((prev) => {
      if (prev.some((t) => t.id === s.id)) return prev;
      return [
        ...prev,
        {
          id: s.id,
          title: s.title,
          done: false,
          priority: s.priority,
          notes: s.rationale,
          checklist: s.checklist,
          sources: s.sources,
        },
      ];
    });
  };

  const addAllToTodo = () => suggestions.forEach(addToTodo);

  const toggleTodo = (id: string, checked: boolean | "indeterminate") => {
    setTodos((prev) =>
      prev.map((t) => (t.id === id ? { ...t, done: !!checked } : t))
    );
  };

  const removeTodo = (id: string) =>
    setTodos((prev) => prev.filter((t) => t.id !== id));

  const updatePriority = (id: string, p: "High" | "Medium" | "Low") =>
    setTodos((prev) =>
      prev.map((t) => (t.id === id ? { ...t, priority: p } : t))
    );

  const moveTodo = (id: string, dir: "up" | "down") => {
    setTodos((prev) => {
      const idx = prev.findIndex((t) => t.id === id);
      if (idx === -1) return prev;
      const newArr = [...prev];
      const swapWith = dir === "up" ? idx - 1 : idx + 1;
      if (swapWith < 0 || swapWith >= newArr.length) return prev;
      [newArr[idx], newArr[swapWith]] = [newArr[swapWith], newArr[idx]];
      return newArr;
    });
  };

  const envNotice = useMemo(() => {
    if (envMode === "unknown") return null;
    if (envMode === "ai") return null;
    return (
      <Alert className="mb-4">
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>Demo mode</AlertTitle>
        <AlertDescription>
          No AI key detected. For model-powered suggestions, set OPENAI_API_KEY
          in your environment (e.g., .env.local) and restart the dev server.
        </AlertDescription>
      </Alert>
    );
  }, [envMode]);

  return (
    <main className="mx-auto max-w-6xl p-4 md:p-8">
      <div className="mb-6">
        <h1 className="text-2xl md:text-3xl font-bold">
          Building Science Assistant
        </h1>
        <p className="text-muted-foreground">
          Get tailored recommendations for better building practice. Primary
          reference: Building Science Corporation. Also informed by Green
          Building Advisor, Fine Homebuilding, Matt Risinger, and Scott True.
        </p>
      </div>

      {envNotice}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle>Project Context</CardTitle>
            <CardDescription>
              Describe your project and optionally add images.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="desc">Description</Label>
              <Textarea
                id="desc"
                placeholder="Example: 1968 cape in CZ5, unvented roof with spray foam, damp basement after heavy rains, considering exterior insulation..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="min-h-[140px]"
              />
            </div>
            <div className="space-y-2">
              <Label>Images</Label>
              <div className="flex items-center gap-2">
                <Input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={(e) => handleFiles(e.target.files)}
                  aria-label="Upload project images"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading}
                >
                  <Upload className="h-4 w-4 mr-2" />
                  {uploading ? "Processing..." : "Add Images"}
                </Button>
              </div>

              {images.length > 0 && (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 mt-2">
                    {images.map((src, idx) => (
                      <div key={idx} className="relative">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={src || "/placeholder.svg"}
                          alt={`Uploaded image ${idx + 1}`}
                          className="h-28 w-full rounded-md object-cover border"
                        />
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          className="absolute top-1 right-1"
                          onClick={() => removeImage(idx)}
                        >
                          <Trash2 className="h-4 w-4" />
                          <span className="sr-only">{`Remove image ${
                            idx + 1
                          }`}</span>
                        </Button>
                      </div>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Images are compressed in your browser for privacy and faster
                    analysis.
                  </p>
                </>
              )}
            </div>
          </CardContent>
          <CardFooter className="flex items-center justify-between">
            <div className="text-xs text-muted-foreground">
              This tool summarizes best practices; always verify local codes and
              manufacturer guidance.
            </div>
            <Button onClick={analyze} disabled={analyzing}>
              {analyzing && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
              Analyze
            </Button>
          </CardFooter>
        </Card>

        <Card className="lg:col-span-7">
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>Suggestions</CardTitle>
              <CardDescription>
                Tailored improvements based on your input.
              </CardDescription>
            </div>
            <Button
              variant="outline"
              onClick={addAllToTodo}
              disabled={suggestions.length === 0}
            >
              <Plus className="h-4 w-4 mr-2" /> Add All to To‑Do
            </Button>
          </CardHeader>
          <CardContent className="space-y-4">
            {suggestions.length === 0 ? (
              <div className="text-sm text-muted-foreground">
                No suggestions yet. Add context and click Analyze.
              </div>
            ) : (
              <div className="space-y-3">
                {suggestions.map((s) => (
                  <Card key={s.id}>
                    <CardHeader className="pb-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <CardTitle className="text-base">{s.title}</CardTitle>
                        <Badge variant="outline">{s.category}</Badge>
                        <PriorityBadge priority={s.priority} />
                      </div>
                      {s.sources?.length > 0 && (
                        <CardDescription className="flex flex-wrap gap-2 mt-1">
                          {s.sources.map((src, i) => (
                            <span
                              key={i}
                              className="inline-flex items-center gap-1 text-xs"
                            >
                              <ExternalLink className="h-3 w-3" />
                              {src.name}
                            </span>
                          ))}
                        </CardDescription>
                      )}
                    </CardHeader>
                    <CardContent className="pt-0">
                      <Accordion type="single" collapsible>
                        <AccordionItem value="details">
                          <AccordionTrigger className="text-sm">
                            Why and how
                          </AccordionTrigger>
                          <AccordionContent>
                            <p className="text-sm">{s.rationale}</p>
                            {s.checklist?.length > 0 && (
                              <>
                                <Separator className="my-3" />
                                <ul className="list-disc pl-5 space-y-1">
                                  {s.checklist.map((c, i) => (
                                    <li key={i} className="text-sm">
                                      {c}
                                    </li>
                                  ))}
                                </ul>
                              </>
                            )}
                          </AccordionContent>
                        </AccordionItem>
                      </Accordion>
                    </CardContent>
                    <CardFooter className="justify-end">
                      <Button size="sm" onClick={() => addToTodo(s)}>
                        <ListTodo className="h-4 w-4 mr-2" /> Add to To‑Do
                      </Button>
                    </CardFooter>
                  </Card>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="mt-8">
        <Card>
          <CardHeader>
            <CardTitle>Project To‑Do</CardTitle>
            <CardDescription>
              Organize suggestions into actionable steps.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {todos.length === 0 ? (
              <div className="text-sm text-muted-foreground">
                No tasks yet. Add items from Suggestions.
              </div>
            ) : (
              <div className="space-y-3">
                {todos.map((t, idx) => (
                  <div key={t.id} className="rounded-md border p-3">
                    <div className="flex items-center gap-2">
                      <Checkbox
                        id={`todo-${t.id}`}
                        checked={t.done}
                        onCheckedChange={(v) => toggleTodo(t.id, v)}
                      />
                      <label
                        htmlFor={`todo-${t.id}`}
                        className={cn(
                          "font-medium",
                          t.done && "line-through text-muted-foreground"
                        )}
                      >
                        {t.title}
                      </label>
                      <div className="ml-auto flex items-center gap-1">
                        <Button
                          size="icon"
                          variant="ghost"
                          onClick={() => moveTodo(t.id, "up")}
                          aria-label="Move up"
                        >
                          <MoveUp className="h-4 w-4" />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          onClick={() => moveTodo(t.id, "down")}
                          aria-label="Move down"
                        >
                          <MoveDown className="h-4 w-4" />
                        </Button>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="outline" size="sm">
                              <PriorityBadge priority={t.priority} />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuLabel>Priority</DropdownMenuLabel>
                            {(["High", "Medium", "Low"] as const).map((p) => (
                              <DropdownMenuItem
                                key={p}
                                onClick={() => updatePriority(t.id, p)}
                              >
                                <div className="flex items-center gap-2">
                                  {t.priority === p && (
                                    <CheckCircle2 className="h-4 w-4 text-primary" />
                                  )}
                                  <span>{p}</span>
                                </div>
                              </DropdownMenuItem>
                            ))}
                          </DropdownMenuContent>
                        </DropdownMenu>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => removeTodo(t.id)}
                          aria-label="Remove"
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                    {t.notes && (
                      <p className="text-sm text-muted-foreground mt-2">
                        {t.notes}
                      </p>
                    )}
                    {t.sources && t.sources.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {t.sources.map((s, i) => (
                          <Badge key={i} variant="outline">
                            {s.name}
                          </Badge>
                        ))}
                      </div>
                    )}
                    {t.checklist && t.checklist.length > 0 && (
                      <Tabs defaultValue="checklist" className="mt-3">
                        <TabsList>
                          <TabsTrigger value="checklist">Checklist</TabsTrigger>
                          <TabsTrigger value="notes">Notes</TabsTrigger>
                        </TabsList>
                        <TabsContent value="checklist">
                          <ul className="list-disc pl-5 space-y-1">
                            {t.checklist.map((c, i) => (
                              <li key={i} className="text-sm">
                                {c}
                              </li>
                            ))}
                          </ul>
                        </TabsContent>
                        <TabsContent value="notes">
                          <p className="text-sm text-muted-foreground">
                            {t.notes || "No additional notes."}
                          </p>
                        </TabsContent>
                      </Tabs>
                    )}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
          <CardFooter className="text-xs text-muted-foreground">
            Tip: Break larger tasks into smaller steps using the checklist.
          </CardFooter>
        </Card>
      </div>
    </main>
  );
}
