// CodeMirror, copyright (c) by Marijn Haverbeke and others
// Distributed under an MIT license: https://codemirror.net/LICENSE

(function(mod) {
  if (typeof exports == "object" && typeof module == "object") // CommonJS
    mod(require("../../lib/codemirror"));
  else if (typeof define == "function" && define.amd) // AMD
    define(["../../lib/codemirror"], mod);
  else // Plain browser env
    mod(CodeMirror);
})(function(CodeMirror) {
  "use strict";

  var WORD = /[\w()_,*\[\].$]+/, RANGE = 500;

  CodeMirror.registerHelper("hint", "anyword", function(editor, options) {
    var word = options && options.word || WORD;
    var range = options && options.range || RANGE;
    var cur = editor.getCursor(), curLine = editor.getLine(cur.line);
    var end = cur.ch, start = end;
    while (start && word.test(curLine.charAt(start - 1))) --start;
    var curWord = start != end && curLine.slice(start, end);
    var list = options && options.list || [], seen = {};
    var re = new RegExp(word.source, "g");
    for (var dir = -1; dir <= 1; dir += 2) {
      var line = cur.line, endLine = Math.min(Math.max(line + dir * range, editor.firstLine()), editor.lastLine()) + dir;
	for (; line != endLine; line += dir) {
          var text = editor.getLine(line), m;
	    text+=" import runtime.BlockProfile runtime.Breakpoint runtime.CPUProfile runtime.Caller runtime.Callers runtime.GC runtime.GOMAXPROCS runtime.GOROOT runtime.Goexit runtime.GoroutineProfile runtime.Gosched runtime.KeepAlive runtime.LockOSThread runtime.MemProfile runtime.MutexProfile runtime.NumCPU runtime.NumCgoCall runtime.NumGoroutine runtime.ReadMemStats runtime.ReadTrace runtime.SetBlockProfileRate runtime.SetCPUProfileRate runtime.SetCgoTraceback runtime.SetFinalizer runtime.SetMutexProfileFraction runtime.Stack runtime.StartTrace runtime.StopTrace runtime.ThreadCreateProfile runtime.UnlockOSThread runtime.Version fmt.Errorf fmt.Fprint fmt.Fprintf fmt.Fprintln fmt.Fscan fmt.Fscanf fmt.Fscanln fmt.Print fmt.Printf fmt.Println fmt.Scan fmt.Scanf fmt.Scanln fmt.Sprint fmt.Sprintf fmt.Sprintln fmt.Sscan fmt.Sscanf fmt.Sscanln math.Abs math.Acos math.Acosh math.Asin math.Asinh math.Atan math.Atan2 math.Atanh math.Cbrt math.Ceil math.Copysign math.Cos math.Cosh math.Dim math.Erf math.Erfc math.Erfcinv math.Erfinv math.Exp math.Exp2 math.Expm1 math.FMA math.Float32bits math.Float32frombits math.Float64bits math.Float64frombits math.Floor math.Frexp math.Gamma math.Hypot math.Ilogb math.Inf math.IsInf math.IsNaN math.J0 math.J1 math.Jn math.Ldexp math.Lgamma math.Log math.Log10 math.Log1p math.Log2 math.Logb math.Max math.Min math.Mod math.Modf math.NaN math.Nextafter math.Nextafter32 math.Pow math.Pow10 math.Remainder math.Round math.RoundToEven math.Signbit math.Sin math.Sincos math.Sinh math.Sqrt math.Tan math.Tanh math.Trunc math.Y0 math.Y1 math.Yn " //doug added
	    text+="os.Chdir(dir_string)_error os.Chmod(name_string,_mode_FileMode)_error os.Chown(name_string,_uid,_gid_int)_error os.Chtimes(name_string,_atime_time.Time,_mtime_time.Time)_error os.Clearenv() os.Environ()_[]string os.Executable()_(string,_error) os.Exit(code_int) os.Expand(s_string,_mapping_func(string)_string)_string os.ExpandEnv(s_string)_string os.Getegid()_int os.Getenv(key_string)_string os.Geteuid()_int os.Getgid()_int os.Getgroups()_([]int,_error) os.Getpagesize()_int os.Getpid()_int os.Getppid()_int os.Getuid()_int os.Getwd()_(dir_string,_err_error) os.Hostname()_(name_string,_err_error) os.IsExist(err_error)_bool os.IsNotExist(err_error)_bool os.IsPathSeparator(c_uint8)_bool os.IsPermission(err_error)_bool os.IsTimeout(err_error)_bool os.Lchown(name_string,_uid,_gid_int)_error os.Link(oldname,_newname_string)_error os.LookupEnv(key_string)_(string,_bool) os.Mkdir(name_string,_perm_FileMode)_error os.MkdirAll(path_string,_perm_FileMode)_error os.NewSyscallError(syscall_string,_err_error)_error os.Pipe()_(r_*File,_w_*File,_err_error) os.Readlink(name_string)_(string,_error) os.Remove(name_string)_error os.RemoveAll(path_string)_error os.Rename(oldpath,_newpath_string)_error os.SameFile(fi1,_fi2_FileInfo)_bool os.Setenv(key,_value_string)_error os.Symlink(oldname,_newname_string)_error os.TempDir()_string os.Truncate(name_string,_size_int64)_error os.Unsetenv(key_string)_error os.UserCacheDir()_(string,_error) os.UserConfigDir()_(string,_error) os.UserHomeDir()_(string,_error) os.Create(name_string)_(*File,_error) os.NewFile(fd_uintptr,_name_string)_*File os.Open(name_string)_(*File,_error) os.OpenFile(name_string,_flag_int,_perm_FileMode)_(*File,_error) os.Lstat(name_string)_(FileInfo,_error) os.Stat(name_string)_(FileInfo,_error) "
	    text+="*File.Chdir()_error *File.Chmod(mode_FileMode)_error *File.Chown(uid,_gid_int)_error *File.Close()_error *File.Fd()_uintptr *File.Name()_string *File.Read(b_[]byte)_(n_int,_err_error) *File.ReadAt(b_[]byte,_off_int64)_(n_int,_err_error) *File.ReadFrom(r_io.Reader)_(n_int64,_err_error) *File.Readdir(n_int)_([]FileInfo,_error) *File.Readdirnames(n_int)_(names_[]string,_err_error) *File.Seek(offset_int64,_whence_int)_(ret_int64,_err_error) *File.SetDeadline(t_time.Time)_error *File.SetReadDeadline(t_time.Time)_error *File.SetWriteDeadline(t_time.Time)_error *File.Stat()_(FileInfo,_error) *File.Sync()_error *File.SyscallConn()_(syscall.RawConn,_error) *File.Truncate(size_int64)_error *File.Write(b_[]byte)_(n_int,_err_error) *File.WriteAt(b_[]byte,_off_int64)_(n_int,_err_error) *File.WriteString(s_string)_(n_int,_err_error) "
	    text+="strings.Clone strings.Compare strings.Contains strings.ContainsAny strings.ContainsRune strings.Count strings.Cut strings.EqualFold strings.Fields strings.FieldsFunc strings.HasPrefix strings.HasSuffix strings.Index strings.IndexAny strings.IndexByte strings.IndexFunc strings.IndexRune strings.Join strings.LastIndex strings.LastIndexAny strings.LastIndexByte strings.LastIndexFunc strings.Map strings.Repeat strings.Replace strings.ReplaceAll strings.Split strings.SplitAfter strings.SplitAfterN strings.SplitN strings.Title strings.ToLower strings.ToLowerSpecial strings.ToTitle strings.ToTitleSpecial strings.ToUpper strings.ToUpperSpecial strings.ToValidUTF8 strings.Trim strings.TrimFunc strings.TrimLeft strings.TrimLeftFunc strings.TrimPrefix strings.TrimRight strings.TrimRightFunc strings.TrimSpace strings.TrimSuffix "
            while (m = re.exec(text)) {
          if (line == cur.line && m[0] === curWord) continue;
		if ((!curWord || m[0].lastIndexOf(curWord, 0) == 0) && !Object.prototype.hasOwnProperty.call(seen, m[0])) {
	      if (m[0].indexOf(".")>0) {
		  if (curWord && curWord.indexOf(".")>0){
		      seen[m[0]] = true;
		      list.push(m[0]);		  
		  }
	      }else{
		  //hint does not have a dot like "runtime.Version"
		  seen[m[0]] = true;
		  list.push(m[0]);
	      }
          }
        }
      }
    }
    return {list: list, from: CodeMirror.Pos(cur.line, start), to: CodeMirror.Pos(cur.line, end)};
  });
});
