var start
var editor
var fromEditor=false
var aiString=""
let originalPos

function removeText(editor, offset) {
    let from = editor.getCursor();
    to = getNewCursorPosition(editor, offset)
    console.log("removeText offset=",offset,"from=",from,"to=",to)
      editor.replaceRange("", from, to);
}
function getNewCursorPosition(editor, offset) {
    let cursor = editor.getCursor();
    let line = editor.getLine(cursor.line);
    let newCh = cursor.ch + offset;
    if (newCh > line.length) {
      cursor.line += Math.floor(newCh / line.length);
      cursor.ch = newCh % line.length;
    } else {
      cursor.ch = newCh;
    }
    return cursor;
}

function getNewPos(pos, offset) {
//    let cursor = pos.line
  //  let line = editor.getLine(cursor.line);
    //console.log("getNewPos cursor.line=",cursor.line,"cursor.ch=",cursor.ch,"offset=",offset,"line.length=",line.length,"line=",line)
    let newCh = pos.ch + offset;
    if (newCh > pos.line.length) {
      pos.line += Math.floor(newCh / pos.line.length);
      pos.ch = newCh % pos.line.length;
    } else {
      pos.ch = newCh;
    }
    return pos;
}
function calculateNewCursorPosition(cursor, charactersToMove) {
    let line = cursor.line;
    let ch = cursor.ch + charactersToMove;
    if (ch < 0) {
      line = line - 1;
      ch = ch + editor.getLine(line).length + 1;
    }
    return {
      line,
      ch
    };
  }
  function getLineAndCharPos(cursorPosition,str) {   
    let lines = str.split("\n");
    let originalLine = cursorPosition.line;
    let originalCh = cursorPosition.ch;
    console.log("WHY lines.length=",lines.length)
    if(lines.length > 1) {
        //no need to include originalCh here because we are replacing the entire line
        return {line: lines.length  + originalLine, ch: lines[lines.length - 1].length};
    }
    return {line: originalLine, ch: str.length + originalCh};
  }
  function calculateEndingCursorPosition(cursorPosition, message) {
    let line = cursorPosition.line;
    let ch = cursorPosition.ch;
  
    let lineText = editor.getLine(line);
    let lineTextLength = lineText.length;
    while (n > lineTextLength) {
      n -= lineTextLength + 1; // +1 to account for the line break
      line++;
      lineText = editor.getLine(line);
      lineTextLength = lineText.length;
    }
    return { line: line, ch: ch + n };
  }

  function calculateEndingCursorPosition(cursorPosition, n) {
    let line = cursorPosition.line;
    let ch = cursorPosition.ch;
  
    let lineText = editor.getLine(line);
    let lineTextLength = lineText.length;
    while (n > lineTextLength) {
      n -= lineTextLength + 1; // +1 to account for the line break
      line++;
      lineText = editor.getLine(line);
      lineTextLength = lineText.length;
    }
    return { line: line, ch: ch + n };
  }
$(document).ready(function(){
    var codeText = $(".codemirror-textarea")[0];
    editor = CodeMirror.fromTextArea(codeText, {
        lineNumbers : true,
        //theme: "dracula", //themes don't work yet
        matchBrackets: true,
        indentUnit: 2,
        tabSize: 2,
        indentWithTabs: true,
        highlightSelectionMatches: {showToken: /\w/, annotateScrollbar: true},
        mode: {name: "go", globalVars: true}
    });

    editor.on("keydown", function (cm, event) {
        //alert("code="+window.event.keyCode)
        //console.log("key=",event.keyCode,"editor.getCursor=",editor.getCursor(),"aiString.length=",aiString.length)
        rowNumber = editor.getCursor().line;
        //oPos=editor.getCursor()
        

        //console.log("START oPos=",oPos)
        let lineHandle = editor.getLineHandle(rowNumber);
        editor.removeLineClass(lineHandle, 'wrap', 'highlight-line'); //cleanup red highlight from prior run of buggy code
        if (event.keyCode == 9 && aiString.length>0){
            //tab key - aiString will only get set for pro users
            event.preventDefault();
            line=editor.getCursor().line
            ch=editor.getCursor().line
            let oPos = {line: line, ch: ch};

            let endingPos=getLineAndCharPos(oPos,aiString)
            
            console.log("KEEP ai suggestion: tab key aiString=",aiString)
            //let newCursor = getNewCursorPosition(cm, aiString.length);
            // Set the cursor to the new position
            //console.log("old cursor pos=",editor.getCursor())
            //console.log("new cursor pos=",newCursor)
            cm.setCursor(endingPos);

            aiString="" //reset
        }else if(aiString.length>0){
            //any other key - aiString will only get set for pro users
            
            //clear ai suggestion if user does not hit tab key
            //console.log("clear ai suggestion aiString.length=",aiString.length,"cm.getCursor",cm.getCursor(),"getNewCursorPosition(cm, aiString.length)=",getNewCursorPosition(cm, aiString.length))
            line=editor.getCursor().line
            ch=editor.getCursor().line
            let oPos = {line: line, ch: ch};
            //console.log("XX originalPos=",originalPos,"aiString.length=",aiString.length)
            //console.log("XX calculateNewCursorPosition(oPos, aiString.length)=",originalPos,aiString.length,calculateNewCursorPosition(oPos, aiString.length))
            //console.log("calculateEndingCursorPosition=",calculateEndingCursorPosition(originalPos, aiString.length))
            
            endingPos=getLineAndCharPos(oPos,aiString)
            console.log("clear ai = getLineAndCharPos(aiString)=endingPos",aiString,endingPos)
            //endingPos=calculateEndingCursorPosition(originalPos, aiString.length+1) 
            //console.log("clear ai - calculateEndingCursorPosition(originalPos, aiString.length))=endingPos",originalPos,aiString.length+1,endingPos)
            //console.log("cm.replaceRange(\"\", originalPos,endingPos)", originalPos,endingPos)
            cm.replaceRange("", originalPos,endingPos)
            aiString="" //reset
            cm.setCursor(originalPos);
        }

        if (event.keyCode == 13) {
            //13 is enter key. control-key command-enter / command-return to run the code. escape key to close the file menu
            var char = (event.metaKey ? '⌘-' : '') + String.fromCharCode(event.keyCode) //keycode mapping keymap command-enter in the editor so the meta-enter key to call runner
                console.log('char='+char+' keyConde='+event.keyCode+' char[0]='+char.charCodeAt(0)+' char[1]='+char.charCodeAt(1)+"char[2]="+char.charCodeAt(2)+"char.len="+char.length)
            if (char.length==3 && char[0] == '⌘' && char[1] == '-' && char[2] == '\r' && event.shiftKey ){
            //with shift key means to run test
            console.log("----------------------------")
            console.log("call gorunner test!!"+event.keyCode)
            runner("test")
            }else if (char.length==3 && char[0] == '⌘' && char[1] == '-' && char[2] == '\r'){
            console.log("----------------------------")
            console.log("call gorunner run!!"+event.keyCode)
            runner("run")
            }
        }else if (event.keyCode == 83){
            //116='s' 83=S
            var char = (event.metaKey ? '⌘-' : '') + String.fromCharCode(event.keyCode)
            console.log('char='+char+' keyConde='+event.keyCode+' char[0]='+char.charCodeAt(0)+' char[1]='+char.charCodeAt(1)+"char[2]="+char.charCodeAt(2)+"char.len="+char.length)
            if (char.length==3 && char[0] == '⌘' && char[1] == '-' && char[2] == 'S'){
            event.preventDefault();
            console.log("----------------------------")
            console.log("call gorunner save!!"+event.keyCode)
            //save file
            saveFile()

            }
        }else if (event.keyCode == 37 && editor.getCursor().line==0 && editor.getCursor().ch==0) {
            //if cursor is in top left corner and user presses left arrow, then go back to the file menu
            //alert("1classname="+document.activeElement.className+" id="+document.activeElement.id+" tagname="+document.activeElement.tagName)
        
            showFiles(); //show the file menu on the left (first time it will be hidden)
            fromEditor=true
        }else if (
            !(event.ctrlKey) &&
            (event.keyCode >= 65 && event.keyCode <= 90) || 
            (event.keyCode >= 97 && event.keyCode <= 122) || 
            (event.keyCode >= 46 && event.keyCode <= 57)
            ||(event.keyCode == 190)
        ) {
            CodeMirror.commands.autocomplete(cm, null, {completeSingle: false});
        }
    });  
    
    //////////////////
    // CodeMirror editor for cleaning up coloring a buggy line red bug after it is fixed
    editor.on('change', (cm, changeObj) => {
       //if (changeObj && changeObj.from && changeObj.from.line) {
        let lineHandle = editor.getLineHandle(changeObj.from.line);
        editor.removeLineClass(lineHandle, 'wrap', 'highlight-line');  
        //}
    });

    if(checkPro()){
        let timer
        let prevLine
        editor.on("change", function(cm, change) {
            clearTimeout(timer);
            let line = cm.getLine(change.from.line);
            if (!line.startsWith("//")) return;
            if(line===prevLine) return

            timer = setTimeout(function() {
                let comment = line.slice(2).trim();
                console.log("line=",line,"comment=",comment)
                if (comment.length === 0 || comment===prevLine) return
                aiString="A.I. says\nsomethingz"
                let newLine = "\n"+aiString;
                let pos = { line: change.from.line, ch: line.length };
                line=cm.getCursor().line
                ch=cm.getCursor().ch
                let poso = { line: line, ch: ch };
                originalPos = { line: line, ch: ch };
                
                cm.replaceRange(newLine, pos);
                //let pos = { line: change.from.line + 1, ch: 0 };
                //cm.replaceRange(newLine + "\n", pos);
                cm.markText(pos, { line: pos.line, ch: pos.ch + newLine.length }, {
                    className: "inserted-text"
                });
                //aiStart=pos.line
                //aiEnd=newLine.length

                cm.setCursor(poso);
                
                prevLine=comment
            }, 2000);
        });
    }

}); //end OnReady

/*
function replaceSelection(cm, active, startEnd, url) {
    if (url) {
        var text = url;
    } else {
        var text = cm.getLine(active.line);
    }
    var start = {
        line: active.line,
        ch: text.length
    };
    var end = {
        line: active.line,
        ch: text.length
    };
    cm.replaceRange(text, start, end);
}
*/


document.onkeydown = function(evt) {
    //console.log("FUNC key=",evt.keyCode,"num buttons=",document.getElementById('fileDirs').getElementsByTagName('button').length)

    if (event.keyCode == 27 ) {
        //esc-key escape key to toggle the file menu
        toggleNavigation(); //show the file menu on the left (first time it will be hidden)
    }
   // alert("classname="+document.activeElement.className+" id="+document.activeElement.id+" tagname="+document.activeElement.tagName)
    if (document.activeElement.className=="leftColumn") {
        //console.log("FUNC key=",evt.keyCode)
        if (event.keyCode == 38 ) {
            //up-key to move up the file menu
            event.preventDefault();
            //document.getElementById('fileDirs').getElementsByTagName('button')[0].focus()
            lastButton=document.getElementById('fileDirs').getElementsByTagName('button').length-1
            activeButton=findActiveButton()
            console.log("activeButton="+activeButton+" lastButton="+lastButton)
            nextActiveButton=activeButton-1
            if (nextActiveButton>lastButton || nextActiveButton<0) {
                nextActiveButton=lastButton //wrap around to the top (the indexOf will also return -1 if not found)
            }
            document.getElementById('fileDirs').getElementsByTagName('button')[nextActiveButton].focus()    

        }else if (event.keyCode == 40 ) {
            //ArrowDown down-key to move down the file menu
            event.preventDefault();
            lastButton=document.getElementById('fileDirs').getElementsByTagName('button').length-1
            activeButton=findActiveButton()
            nextActiveButton=activeButton+1
            console.log("activeButton="+activeButton+" lastButton="+lastButton+" nextActiveButton="+nextActiveButton)
            if (nextActiveButton>lastButton || nextActiveButton<0) {
                nextActiveButton=0 //wrap around to the top (the indexOf will also return -1 if not found)
            }
            document.getElementById('fileDirs').getElementsByTagName('button')[nextActiveButton].focus()    
        }else if (event.keyCode == 37) {
            //ArrowBack left-key to move back down the file menu closer to /home (left arrow)
            event.preventDefault();
            console.log("AA")
            if (fromEditor) {
                console.log("BB")
                buttonName=document.getElementById("fileName").innerHTML
                console.log("FUNC cc.js here currentPath",currentPath,",",buttonName)
                pathOpen(currentPath,buttonName)
                showFiles()
                fromEditor=false
            }else{
                console.log("CC")
                arr = currentPath.split("/")
                buttonName=arr[arr.length-1]
                
                console.log("FUNC cc.js here backPath",backPath,"currentPath",currentPath,"buttonName=",buttonName)
                pathOpen(backPath,buttonName)
            }
            console.log("DD")


        }else if (event.keyCode == 39 ) {
            //ArrowForward right-key to move forward up the file menu closer to the files at the end (right arrow), same effect as a click or enter key
            event.preventDefault();
            document.activeElement.click()
        }
    }
    //console.log("FUNC YO cc.js ",evt.keyCode);
}

function findActiveButton() {
    //find the index of the active button in the file menu
    for (i=0;i<document.getElementById('fileDirs').getElementsByTagName('button').length;i++) {
        if (document.getElementById('fileDirs').getElementsByTagName('button')[i]==document.activeElement) {
            return i
        }
    }
    return -1
}


$(document).ready(function() {
    //initSharing({
    //    codeEl: '#code',
    //    shareEl: '#share',
    //    shareURLEl: '#shareURL',
    //});
    $('#code').linedtextarea();
    $('#code').attr('first', 'off');
    if (!WebAssembly || !WebAssembly.instantiate) {
        $('#run').val('Unsupported Browser');
        $('#controls input').attr('disabled', true);
        return;
    }
 
    let cmds = {};
    let saveResult = {}; //unused , this is a placeholder to cache the compiled wasm instances in a hash table
    const exec = (wasm, name, args) => new Promise((resolve, reject) => {
        const go = new Go();
        go.exit = resolve;
        go.argv = go.argv.concat(args || []);
	WebAssembly.instantiate(wasm, go.importObject).then((result) => go.run(result.instance)).catch(reject);
    });

    playground({
	codeEl: '#code',
	outputEl: '#output',
	runEl: '#run',
	enableHistory: false,
	enableShortcuts: true,
        transport: {
            Run: (body, output) => {
                const decoder = new TextDecoder('utf-8');
		const encoder = new TextEncoder('utf-8');
		goStderr = (buf) => {
                    output({
                        Kind: 'stderr',
                        Body: decoder.decode(buf),
                    });
                };
	    }
	}
    });
    
		    $('#controls input').attr('disabled', false);                   
});



/*
let timer
editor.on("change", function(cm, change) {
    clearTimeout(timer);
  
    let line = cm.getLine(change.from.line);
    if (!line.startsWith("// ")) return;
  
    timer = setTimeout(function() {
      let comment = line.slice(2).trim();
      console.log("comment=",comment)
      if (comment.length === 0) return;
  
      let newLine = " Inserted text: " + comment;
      cm.replaceRange(newLine + "\n", { line: change.from.line + 1, ch: 0 });
    }, 2000);
  });
  */

