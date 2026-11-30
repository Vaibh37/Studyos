import DialogSurface from "../DialogSurface";
﻿import {
  useEffect,
  useRef,
  useState,
} from "react";

import {
  createPortal,
} from "react-dom";

import {
  Download,
  File,
  FileImage,
  FileText,
  LoaderCircle,
  X,
} from "../icons";

import {
  formatAttachmentSize,
  getGroupAttachmentDownloadUrl,
} from "../../services/groupAttachmentData";
import { observeChatPreview } from "../../services/chatPreviewVisibility.js";


// =========================================================
// HELPERS
// =========================================================

const isImageAttachment =
  (
    attachment
  ) =>
    String(
      attachment?.mimeType ||
        ""
    ).startsWith(
      "image/"
    );


const getFileIcon =
  (
    attachment
  ) => {
    const mimeType =
      String(
        attachment?.mimeType ||
          ""
      );


    if (
      mimeType.startsWith(
        "image/"
      )
    ) {
      return FileImage;
    }


    if (
      mimeType ===
        "application/pdf" ||
      mimeType.startsWith(
        "text/"
      )
    ) {
      return FileText;
    }


    return File;
  };


// =========================================================
// CHAT ATTACHMENT CARD
// =========================================================

function ChatAttachmentCard({
  groupId,
  messageId,
  attachment,
}) {
  const previewRef = useRef(null);
  const requestedPreview = useRef(null);
  const requestPreview = useRef(null);
  const openWhenReady = useRef(false);

  const [
    previewUrl,
    setPreviewUrl,
  ] =
    useState("");


  const [
    previewLoading,
    setPreviewLoading,
  ] =
    useState(false);


  const [
    downloading,
    setDownloading,
  ] =
    useState(false);


  const [
    failedPreview,
    setFailedPreview,
  ] =
    useState(false);


  const [
    previewRefreshKey,
    setPreviewRefreshKey,
  ] =
    useState(0);


  const [
    previewRetryCount,
    setPreviewRetryCount,
  ] =
    useState(0);


  const [
    previewOpen,
    setPreviewOpen,
  ] =
    useState(false);


  const [
    portalHost,
    setPortalHost,
  ] =
    useState(() => {
      if (
        typeof document ===
        "undefined"
      ) {
        return null;
      }


      return (
        document.fullscreenElement ||
        document.body
      );
    });


  const imageAttachment =
    isImageAttachment(
      attachment
    );


  const FileIcon =
    getFileIcon(
      attachment
    );


  // =======================================================
  // KEEP PORTAL HOST CURRENT
  // =======================================================

  useEffect(
    () => {
      const syncPortalHost =
        () => {
          setPortalHost(
            document.fullscreenElement ||
              document.body
          );
        };


      syncPortalHost();


      document.addEventListener(
        "fullscreenchange",
        syncPortalHost
      );


      return () => {
        document.removeEventListener(
          "fullscreenchange",
          syncPortalHost
        );
      };
    },
    []
  );


  // =======================================================
  // IMAGE PREVIEW URL (visibility-gated; explicit activation and retries
  // still get a fresh authorized URL)
  // =======================================================

  useEffect(() => {
    let active = true;
    let activated = false;
    let stopWatching = () => {};
    const storageKey = attachment?.storageKey;
    if (!groupId || !messageId || !storageKey || !imageAttachment) {
      requestedPreview.current = null;
      openWhenReady.current = false;
      setPreviewUrl("");
      setPreviewLoading(false);
      return;
    }

    const key = JSON.stringify([groupId, messageId, storageKey, attachment?.mimeType]);
    const loadPreview = async () => {
      try {
        setPreviewLoading(true);
        setFailedPreview(false);
        const response = await getGroupAttachmentDownloadUrl({ groupId, messageId, storageKey });
        if (active) {
          setPreviewUrl(response.downloadUrl);
          if (openWhenReady.current) {
            openWhenReady.current = false;
            setPortalHost(document.fullscreenElement || document.body);
            setPreviewOpen(true);
          }
        }
      } catch (error) {
        console.error("Attachment preview failed:", error);
        if (active) {
          openWhenReady.current = false;
          setFailedPreview(true);
          setPreviewUrl("");
        }
      } finally {
        if (active) setPreviewLoading(false);
      }
    };

    const activate = () => {
      if (!active || activated) return;
      activated = true;
      stopWatching();
      requestedPreview.current = key;
      void loadPreview();
    };
    requestPreview.current = activate;

    if (requestedPreview.current === key) {
      // Recover an expired or failed image URL without waiting for visibility
      // again (the lightbox may be open).
      activate();
    } else {
      requestedPreview.current = null;
      openWhenReady.current = false;
      setPreviewUrl("");
      setPreviewLoading(false);
      setFailedPreview(false);
      setPreviewRetryCount(0);
      setPreviewOpen(false);
      stopWatching = observeChatPreview(previewRef.current, activate);
    }
    return () => {
      active = false;
      stopWatching();
      requestPreview.current = null;
      openWhenReady.current = false;
    };
  }, [
    groupId,
    messageId,
    attachment?.storageKey,
    attachment?.mimeType,
    imageAttachment,
    previewRefreshKey,
  ]);


  // =======================================================
  // PREVIEW URL RECOVERY
  // =======================================================

  const handlePreviewImageLoad =
    () => {
      setFailedPreview(
        false
      );

      setPreviewRetryCount(
        0
      );
    };


  const handlePreviewImageError =
    () => {
      if (
        previewRetryCount >=
        1
      ) {
        setFailedPreview(
          true
        );

        setPreviewLoading(
          false
        );

        return;
      }


      setFailedPreview(
        false
      );

      setPreviewRetryCount(
        1
      );

      setPreviewLoading(
        true
      );

      setPreviewRefreshKey(
        (
          current
        ) =>
          current + 1
      );
    };

  // FULLSCREEN IMAGE PREVIEW
  // =======================================================

  useEffect(
    () => {
      if (
        !previewOpen
      ) {
        return undefined;
      }


      const previousOverflow =
        document.body.style.overflow;


      document.body.style.overflow =
        "hidden";


      const handleKeyDown =
        (
          event
        ) => {
          if (
            event.key !==
            "Escape"
          ) {
            return;
          }


          event.preventDefault();

          event.stopPropagation();

          event.stopImmediatePropagation();


          setPreviewOpen(
            false
          );
        };


      window.addEventListener(
        "keydown",
        handleKeyDown,
        true
      );


      return () => {
        window.removeEventListener(
          "keydown",
          handleKeyDown,
          true
        );


        document.body.style.overflow =
          previousOverflow;
      };
    },
    [
      previewOpen,
    ]
  );


  // =======================================================
  // OPEN / CLOSE PREVIEW
  // =======================================================

  const openPreview = () => {
    if (failedPreview) return;
    if (!previewUrl || previewLoading) {
      openWhenReady.current = true;
      requestPreview.current?.();
      return;
    }
    setPortalHost(document.fullscreenElement || document.body);
    setPreviewOpen(true);
  };


  const closePreview =
    () => {
      setPreviewOpen(
        false
      );
    };


  // =======================================================
  // DOWNLOAD
  // =======================================================

  const handleDownload =
    async (
      event
    ) => {
      event?.stopPropagation();


      if (
        downloading ||
        !groupId ||
        !messageId ||
        !attachment?.storageKey
      ) {
        return;
      }


      try {
        setDownloading(
          true
        );


        const response =
          await getGroupAttachmentDownloadUrl({
            groupId,

            messageId,

            storageKey:
              attachment.storageKey,
          });


        const anchor =
          document.createElement(
            "a"
          );


        anchor.href =
          response.downloadUrl;

        anchor.rel =
          "noopener noreferrer";

        anchor.target =
          "_blank";


        document.body.appendChild(
          anchor
        );


        anchor.click();


        anchor.remove();
      } catch (
        error
      ) {
        console.error(
          "Attachment download failed:",
          error
        );
      } finally {
        setDownloading(
          false
        );
      }
    };


  // =======================================================
  // LIGHTBOX
  // =======================================================

  const lightbox =
    previewOpen &&
    previewUrl &&
    !failedPreview ? (
      <DialogSurface onDismiss={closePreview} initialFocus='button[aria-label="Close image preview"]'
        className="chats-image-lightbox"
        role="dialog"
        aria-modal="true"
        aria-label={
          attachment?.fileName ||
          "Image preview"
        }
        onMouseDown={(
          event
        ) => {
          if (
            event.target ===
            event.currentTarget
          ) {
            closePreview();
          }
        }}
      >
        <div className="chats-image-lightbox-toolbar">
          <div className="chats-image-lightbox-name">
            {attachment?.fileName ||
              "Image"}
          </div>


          <div className="chats-image-lightbox-actions">
            <button
              type="button"
              onClick={
                handleDownload
              }
              disabled={
                downloading
              }
              aria-label="Download image"
              title="Download"
            >
              {downloading ? (
                <LoaderCircle
                  size={19}
                  className="chats-attachment-spinner"
                />
              ) : (
                <Download
                  size={19}
                />
              )}
            </button>


            <button
              type="button"
              onClick={
                closePreview
              }
              aria-label="Close image preview"
              title="Close"
            >
              <X
                size={21}
              />
            </button>
          </div>
        </div>


        <div
          className="chats-image-lightbox-content"
          onMouseDown={(
            event
          ) => {
            if (
              event.target ===
              event.currentTarget
            ) {
              closePreview();
            }
          }}
        >
          <img
            src={
              previewUrl
            }
            alt={
              attachment?.fileName ||
              "Chat attachment"
            }
            draggable="false"
            onLoad={
              handlePreviewImageLoad
            }
            onError={
              handlePreviewImageError
            }
          />
        </div>
      </DialogSurface>
    ) : null;


  // =======================================================
  // RENDER
  // =======================================================

  return (
    <>
      <div
        className={`chats-attachment-card ${
          imageAttachment
            ? "is-image"
            : "is-file"
        }`}
      >
        {imageAttachment && (
          <div ref={previewRef} className="chats-attachment-preview">
            {failedPreview && !previewLoading ? (
              <div className="chats-attachment-preview-state"><FileImage size={22} /></div>
            ) : (
              <button
                type="button"
                className="chats-attachment-preview-button"
                onFocus={() => requestPreview.current?.()}
                onBlur={() => { openWhenReady.current = false; }}
                onKeyDown={event => { if (event.key === "Escape") openWhenReady.current = false; }}
                onClick={openPreview}
                aria-label={`Open ${attachment?.fileName || "image"} preview`}
                aria-busy={previewLoading || undefined}
                title="Open image"
              >
                {previewLoading ? (
                  <span className="chats-attachment-preview-state">
                    <LoaderCircle size={20} className="chats-attachment-spinner" />
                  </span>
                ) : previewUrl ? (
                  <img
                    src={previewUrl}
                    alt={attachment?.fileName || "Chat attachment"}
                    loading="lazy"
                    onLoad={handlePreviewImageLoad}
                    onError={handlePreviewImageError}
                  />
                ) : (
                  <span className="chats-attachment-preview-state"><FileImage size={22} /></span>
                )}
              </button>
            )}
          </div>
        )}


        {!imageAttachment && (
          <div className="chats-attachment-info">
            <span className="chats-attachment-file-icon">
              <FileIcon
                size={18}
              />
            </span>


            <div className="chats-attachment-details">
              <strong
                title={
                  attachment?.fileName ||
                  "Attachment"
                }
              >
                {attachment?.fileName ||
                  "Attachment"}
              </strong>


              <span>
                {formatAttachmentSize(
                  attachment?.size
                )}
              </span>
            </div>


            <button
              type="button"
              className="chats-attachment-download"
              onClick={
                handleDownload
              }
              disabled={
                downloading
              }
              aria-label={`Download ${
                attachment?.fileName ||
                "attachment"
              }`}
              title="Download"
            >
              {downloading ? (
                <LoaderCircle
                  size={17}
                  className="chats-attachment-spinner"
                />
              ) : (
                <Download
                  size={17}
                />
              )}
            </button>
          </div>
        )}
      </div>


      {lightbox &&
        portalHost &&
        createPortal(
          lightbox,
          portalHost
        )}
    </>
  );
}


export default ChatAttachmentCard;
