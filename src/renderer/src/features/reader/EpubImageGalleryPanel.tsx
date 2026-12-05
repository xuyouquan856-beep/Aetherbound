import { ArrowSquareOut, CaretLeft, CaretRight, ImageSquare, Minus, Plus, X } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { EpubGalleryImage, EpubImageCatalog, ImageLocation } from "./epub-image-catalog.js";
import { ReaderSelect } from "./ReaderSelect.js";

type Props = {
  publicationBytes: Uint8Array | null;
  open: boolean;
  onChapters(): void;
  onNavigate(href: string): void;
  onClose(): void;
};

let thumbnailWork: Promise<unknown> = Promise.resolve();

function useImageUrl(catalog: EpubImageCatalog, image: EpubGalleryImage, enabled: boolean, thumbnail = false) {
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    const load = async () => {
      if (controller.signal.aborted) throw new DOMException("Aborted","AbortError");
      const bytes = await catalog.readImage(image, controller.signal);
      const blob = new Blob([Uint8Array.from(bytes)], {type:image.mediaType});
      if (!thumbnail || !globalThis.createImageBitmap || !globalThis.OffscreenCanvas) return blob;
      let bitmap: ImageBitmap;
      try { bitmap = await createImageBitmap(blob,{resizeWidth:280,resizeQuality:"medium"}); }
      catch { return blob; }
      try {
        if (controller.signal.aborted) throw new DOMException("Aborted","AbortError");
        const canvas = new OffscreenCanvas(bitmap.width,bitmap.height);
        canvas.getContext("2d")!.drawImage(bitmap,0,0);
        return await canvas.convertToBlob({type:"image/webp",quality:.75});
      } finally { bitmap.close(); }
    };
    const task = thumbnail ? thumbnailWork.catch(()=>undefined).then(load) : load();
    if (thumbnail) thumbnailWork = task.catch(()=>undefined);
    task.then(blob => {
      if (controller.signal.aborted) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [catalog, image, enabled, thumbnail]);

  return { url, failed, markFailed: () => setFailed(true) };
}

function ImageTile({ image, label, catalog, onOpen }: {
  label: string;
  image: EpubGalleryImage;
  catalog: EpubImageCatalog;
  onOpen(): void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(false);
  const { url, failed, markFailed } = useImageUrl(catalog, image, visible, true);

  useEffect(() => {
    const element = button.current;
    if (!element) return;
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setVisible(true);
        observer.disconnect();
      }
    }, { root: element.closest(".epub-gallery-list"), rootMargin: "180px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return <button className="epub-gallery-tile" type="button" ref={button} onClick={onOpen} aria-label={`查看${label}`}>
    <span className="epub-gallery-tile__picture">
      {url && !failed ? <img src={url} alt="" loading="lazy" onError={markFailed} /> : <ImageSquare size={26} aria-hidden="true" />}
    </span>
    <span className="epub-gallery-tile__label">{label}{failed ? " · 无法载入" : ""}</span>
  </button>;
}

function PreviewCanvas({ catalog, image, zoom, onReady, fitRatio }: {
  catalog: EpubImageCatalog;
  image: EpubGalleryImage;
  zoom: number | null;
  onReady(ready: boolean): void;
  fitRatio: { current: number };
}) {
  const { url, failed, markFailed } = useImageUrl(catalog, image, true);
  const [naturalWidth, setNaturalWidth] = useState(0);
  const canvas = useRef<HTMLDivElement>(null);
  const [naturalHeight, setNaturalHeight] = useState(0);

  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element || !naturalWidth || !naturalHeight) return;
    const resize = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      fitRatio.current = Math.max(1, Math.round(100 * Math.min(width / naturalWidth, height / naturalHeight, 1)));
    });
    resize.observe(element);
    return () => resize.disconnect();
  }, [fitRatio, naturalHeight, naturalWidth]);

  return <div className="epub-image-preview__canvas" ref={canvas} data-fit={zoom === null} tabIndex={0} aria-label="图片浏览区域">
    {url && !failed ? <img
      src={url} alt={image.label} draggable={false}
      style={zoom !== null && naturalWidth ? { width: naturalWidth * zoom / 100 } : undefined}
      onLoad={event => { setNaturalWidth(event.currentTarget.naturalWidth); setNaturalHeight(event.currentTarget.naturalHeight); onReady(true); }}
      onError={() => { markFailed(); onReady(false); }}
    /> : <p role="status">{failed ? "这张图片暂时无法打开。" : "正在载入图片…"}</p>}
  </div>;
}

function ImagePreview({ image, label, catalog, index, count, links, onNavigate, onStep, onClose }: {
  label: string;
  image: EpubGalleryImage;
  catalog: EpubImageCatalog;
  index: number;
  count: number;
  links?: ImageLocation[];
  onNavigate(href: string): void;
  onStep(step: -1 | 1): void;
  onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [zoom, setZoom] = useState<number | null>(null);
  const fitRatio = useRef(100);
  const [readyImage, setReadyImage] = useState<EpubGalleryImage | null>(null);
  const ready = readyImage === image;

  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  function step(offset: -1 | 1) {
    if (index + offset < 0 || index + offset >= count) return;
    setReadyImage(null);
    setZoom(null);
    onStep(offset);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.stopPropagation();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    // The canvas needs its normal arrow scrolling at original size or higher.
    if (zoom !== null && event.target instanceof Element && event.target.closest(".epub-image-preview__canvas")) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      event.stopPropagation();
      step(event.key === "ArrowLeft" ? -1 : 1);
    }
  }

  return <dialog
    className="epub-image-preview"
    aria-label={`${label}大图`}
    ref={dialog}
    onCancel={event => { event.preventDefault(); onClose(); }}
    onKeyDown={onKeyDown}
  >
    <header className="epub-image-preview__header">
      <div className="epub-image-preview__position" aria-live="polite"><strong>{label}</strong><span>{index + 1} / {count}</span></div>
      <button autoFocus className="icon-button" type="button" aria-label="关闭图片预览" onClick={onClose}><X size={22} /></button>
    </header>
    <PreviewCanvas key={image.href} catalog={catalog} image={image} zoom={zoom} fitRatio={fitRatio} onReady={value => setReadyImage(value ? image : null)} />
    <footer className="epub-image-preview__toolbar">
      <div role="group" aria-label="图片切换">
        <button className="icon-button" type="button" onClick={() => step(-1)} disabled={index === 0} aria-label="上一张图片"><CaretLeft size={19} /></button>
        <button className="icon-button" type="button" onClick={() => step(1)} disabled={index === count - 1} aria-label="下一张图片"><CaretRight size={19} /></button>
      </div>
      <div role="group" aria-label="图片缩放">
        <button className="button" type="button" onClick={() => setZoom(null)} aria-pressed={zoom === null}>适合窗口</button>
        <button className="button" type="button" onClick={() => setZoom(100)} disabled={!ready} aria-pressed={zoom === 100}>原始尺寸</button>
        <button className="icon-button" type="button" onClick={() => setZoom(Math.max(1, (zoom ?? fitRatio.current) - 25))} disabled={!ready || zoom === 1} aria-label="缩小"><Minus size={19} /></button>
        <output aria-label="图片缩放比例">{zoom === null ? "适合" : `${zoom}%`}</output>
        <button className="icon-button" type="button" onClick={() => setZoom(Math.min(300, (zoom ?? fitRatio.current) + 25))} disabled={!ready || zoom === 300} aria-label="放大"><Plus size={19} /></button>
      </div>
      {links?.length === 1 && <button className="button" type="button" title={links[0].chapter} onClick={() => onNavigate(links[0].href)}><ArrowSquareOut size={16} />跳到正文</button>}
      {links && links.length > 1 && <ReaderSelect label="选择正文位置" value="" placeholder={`跳到正文（${links.length} 处）`}
        options={links.map((link,index)=>({value:link.href,label:`${index+1} · ${link.chapter}`}))} onChange={onNavigate} />}
      {links?.length === 0 && <small>已扫描章节中没有找到这张图的位置</small>}
    </footer>
  </dialog>;
}

export function EpubImageGalleryPanel({ publicationBytes, open, onChapters, onNavigate, onClose }: Props) {
  const [visited, setVisited] = useState(false);
  useEffect(() => { if (open) setVisited(true); }, [open]);
  const [loaded, setLoaded] = useState<{ bytes: Uint8Array; catalog: EpubImageCatalog | null }>();
  const [locations, setLocations] = useState<{ catalog: EpubImageCatalog; links: ReadonlyMap<string, ImageLocation[]> }>();
  const [shown, setShown] = useState(24);
  const [selected, setSelected] = useState<number | null>(null);
  const current = loaded?.bytes === publicationBytes ? loaded : undefined;
  const catalog = current?.catalog;

  useEffect(() => {
    if (!(open || visited) || !publicationBytes || current) return;
    let cancelled = false;
    import("./epub-image-catalog.js")
      .then(({ openEpubImageCatalog }) => cancelled ? undefined : openEpubImageCatalog(publicationBytes))
      .then(result => {
        if (result && !cancelled) setLoaded({ bytes: publicationBytes, catalog: result });
      }, () => {
        if (!cancelled) setLoaded({ bytes: publicationBytes, catalog: null });
      });
    return () => { cancelled = true; };
  }, [visited, publicationBytes, current]);

  useEffect(() => {
    setSelected(null);
    setShown(24);
  }, [publicationBytes]);

  useEffect(() => {
    if (!open) setSelected(null);
  }, [open]);

  useEffect(() => {
    if (!catalog || locations?.catalog === catalog) return;
    const controller = new AbortController();
    void catalog.indexImageLocations(controller.signal).then(links => {
      if (!controller.signal.aborted) setLocations({ catalog, links });
    });
    return () => controller.abort();
  }, [catalog, locations]);

  const links = catalog && locations?.catalog === catalog ? locations.links : undefined;
  const images = useMemo(() => {
    const imagesByHref = new Map(catalog?.images.map(image => [image.href, image]));
    return [...new Set([
    ...(catalog?.images.filter(image => image.label === "封面") ?? []),
    ...Array.from(links?.keys() ?? [], href => imagesByHref.get(href)!),
    ...(catalog?.images ?? []),
    ])];
  }, [catalog, links]);
  const labelAt = (index: number) => images[index].label === "封面" ? "封面" : `插图 ${index + (images[0]?.label === "封面" ? 0 : 1)}`;
  return <aside className="reader-panel reader-panel--chapters" data-open={open} aria-label="图片目录" aria-hidden={!open} inert={!open}>
    <header className="panel-header">
      <div><strong>图片目录</strong><span>{catalog ? `${images.length} 张图片` : "封面与插图"}</span></div>
      <button className="icon-button" type="button" aria-label="收起图片目录" onClick={onClose}><X size={20} /></button>
    </header>
    <div className="reader-catalog-tabs" role="group" aria-label="目录类型">
      <button type="button" onClick={onChapters}>章节</button>
      <button type="button" data-active="true" aria-current="page">图片</button>
    </div>
    {(open || visited) && <div className="epub-gallery-list">
      {!current ? <p className="epub-gallery-message" role="status">正在整理图片…</p>
        : !catalog ? <p className="epub-gallery-message" role="status">这本书的图片目录暂时无法打开。</p>
          : !links && catalog.images.length > 0 ? <p role="status">正在按章节整理插图…</p>
          : images.length === 0 ? <p className="epub-gallery-message" role="status">这本书没有可浏览的封面或插图。</p>
            : <>
              <div className="epub-gallery-grid">
                {images.slice(0, shown).map((image, index) => <ImageTile key={image.href} label={labelAt(index)} image={image} catalog={catalog} onOpen={() => setSelected(index)} />)}
              </div>
              {shown < images.length && <button className="epub-gallery-more" type="button" onClick={() => setShown(count => count + 24)}>显示更多图片（{Math.min(shown, images.length)} / {images.length}）</button>}
            </>}
    </div>}
    {open && catalog && selected !== null && images[selected] && <ImagePreview
      image={images[selected]} label={labelAt(selected)}
      catalog={catalog}
      index={selected}
      count={images.length}
      links={links?.get(images[selected].href) ?? []}
      onNavigate={href => { setSelected(null); onNavigate(href); }}
      onStep={step => setSelected(index => index === null ? null : Math.max(0, Math.min(images.length - 1, index + step)))}
      onClose={() => setSelected(null)}
    />}
  </aside>;
}
