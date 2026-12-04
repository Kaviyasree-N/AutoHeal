# Security Summary

**Reviewed Files**: 28
**Issues Resolved**: 3

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Unbounded ZIP Upload Buffering | `backend/routes/deployments.py` | 122 | `await file.read()` loaded the entire uploaded archive into memory before size validation ran. | Medium | Fixed | Added bounded streaming reader `_read_upload_bounded()` aborting with HTTP 413 as soon as bytes exceed `MAX_UPLOAD_SIZE_MB`. |
| ZIP Decompression Spoof Defense | `backend/services/docker_service.py` | 110 | Extraction checked declared `info.file_size` headers before copying, which could miss spoofed compressed sizes. | Medium | Fixed | Replaced `shutil.copyfileobj` with chunked extraction counting actual written bytes against `MAX_EXTRACTED_SIZE_MB`, alongside symlink and `os.path.realpath` traversal blocking. |
| Windows Port Probe Collisions | `backend/services/docker_service.py` | 184 | `SO_REUSEADDR` during `allocate_free_host_port()` could report an already-listening Windows port as free. | Low | Fixed | Removed `SO_REUSEADDR` from availability checks and added a `connect_ex` probe before binding. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Secrets | `server/sreDiagnosis.ts` | `GEMINI_API_KEY` is accessed strictly in server-side `process.env` and never exposed in client bundles or frontend requests. |
| ZIP Path Traversal & Symlinks | `backend/services/docker_service.py` | Rejects symlinks (`S_IFLNK`), `..` segments, absolute paths, and verifies `os.path.realpath` confinement inside the per-deployment workspace. |
| Container Isolation | `backend/services/docker_service.py` | Containers run with `mem_limit`, `cpu_quota`, `pids_limit`, `no-new-privileges:true`, and zero Docker socket bind mounts. |
| Command & Filesystem Safety | `backend/services/fix_validator.py`, `server/sreDiagnosis.ts` | Gemini outputs are restricted to declarative config edits, checked against shell-command regexes, validated against `APPROVED_PYTHON_PACKAGES`, and `unknown_error` is rejected with HTTP 422. |
| Secret Non-Invention | `backend/services/fix_validator.py` | Missing environment variables never fabricate values—they require explicit user `env_overrides` or configured `DEMO_ENV_OVERRIDES_JSON`. |
| CORS & Payload Limits | `backend/main.py`, `server.ts` | CORS uses explicit origin allowlists (`CORS_ORIGINS`), Express disables `x-powered-by`, and `/api/ai/diagnose` bounds payloads to 512 KB / 100,000 log characters. |

## PoC Verification

### 1. Zip Slip & Symlink Path Traversal Defense
| Field | Value |
|---|---|
| Issue Type | Path Traversal / Symlink Escape via Uploaded ZIP |
| Impact | High |
| Affected File | `backend/services/docker_service.py:98-124` |
| Test Scenario | Uploading a ZIP archive containing an entry named `../../etc/cron.d/pwn` or a symlink entry pointing outside the workspace. |

#### How It Was Fixed
The extractor inspects every `ZipInfo` entry's mode and path before creating files, rejecting symlinks, `..` components, absolute paths, and any resolved target outside `os.path.realpath(workspace_dir)`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Archive bytes pass bounded upload check (`_read_upload_bounded`) | Enters `extract_and_validate_zip` |
| 2 | `unix_mode == stat.S_IFLNK` or `".." in member_path.parts` or `dest_real` fails `startswith(workspace_real + os.sep)` | Raises `ZipValidationError` |
| 3 | Workspace directory is cleaned up (`shutil.rmtree`) and route returns HTTP `400` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Archive extraction cannot write files or follow symlinks outside the isolated deployment workspace.

### 2. Unbounded ZIP Upload & Spoofed Size Exhaustion
| Field | Value |
|---|---|
| Issue Type | Resource Exhaustion via Oversized Upload / Spoofed ZIP Header |
| Impact | Medium |
| Affected File | `backend/routes/deployments.py:44`, `backend/services/docker_service.py:129` |
| Test Scenario | Sending a 100 MB upload or a compressed payload claiming 1 KB in header metadata that expands beyond `MAX_EXTRACTED_SIZE_MB`. |

#### How It Was Fixed
Uploads are streamed in 256 KB chunks up to `MAX_UPLOAD_SIZE_MB`, and extraction streams 64 KB chunks while tracking cumulative written bytes.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `_read_upload_bounded` tracks `total += len(chunk)` | Aborts with HTTP `413` before full buffering |
| 2 | `zf.open(info)` reads 64 KB chunks and increments `total_uncompressed` | Raises `ZipValidationError` as soon as `total_uncompressed > max_uncompressed` |
| 3 | Partial workspace is deleted and HTTP `400` returned | **Handled Safely** |

#### Conclusion
**Fix Verified** - Neither oversized uploads nor spoofed-size ZIP bombs can exhaust backend memory or disk limits.
