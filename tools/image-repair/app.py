import os
import sys
import tkinter as tk
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tkinter import ttk, filedialog, messagebox

from PIL import Image, ImageTk
from repair import (MODEL, PICTURES, VIDEO, output_directory, read_picture, video_frame, video_preview,
                    repair_image, probe, export, corner)


class Window:
    def __init__(self, root):
        self.root = root
        self.pool = ThreadPoolExecutor(max_workers=1)
        self.busy = False
        self.path = self.frame = self.preview = self.anchor = None
        self.boxes = []
        self.fast = tk.BooleanVar(value=True)
        self.enhance = tk.BooleanVar(value=False)
        self.moving = tk.BooleanVar()
        self.template = None
        self.status = tk.StringVar(value='打开图片或本地视频，在画面上拖框选区。图片快速模式无需模型。')
        self.title = tk.StringVar(value='选区修复')
        self.time = tk.DoubleVar()
        root.title('选区修复 · 图片与视频')
        root.geometry(f'{min(root.winfo_screenwidth()-80,1080)}x{min(root.winfo_screenheight()-110,830)}')
        root.minsize(805, 490)
        root.configure(bg='#f1f4f6')
        style = ttk.Style()
        style.theme_use('clam')
        style.configure('TButton', font=('Microsoft YaHei UI',10), padding=(10,7), borderwidth=0,
                        background='#e1e8ed', foreground='#193546')
        style.map('TButton', background=[('active','#cfdee7')])
        style.configure('Main.TButton', foreground='white', background='#09645c')
        style.map('Main.TButton', background=[('active','#09534e')])
        bar = tk.Frame(root,bg='#f1f4f6')
        bar.pack(fill='x',padx=16,pady=12)
        self.buttons = []
        def button(parent, label, action, main=False):
            btn = ttk.Button(parent,text=label,command=action,style='Main.TButton' if main else 'TButton')
            btn.pack(side='left',padx=3)
            self.buttons.append(btn)
            return btn
        button(bar,'打开文件',self.choose,True)
        button(bar,'框选右下角',self.preset)
        button(bar,'撤销',self.undo)
        button(bar,'清空',self.reset)
        self.speed = ttk.Checkbutton(bar,text='图片快速模式',variable=self.fast,command=self.invalidate)
        self.speed.pack(side='right')
        if not MODEL.is_file():
            self.speed.state(['disabled'])
        self.detail = ttk.Checkbutton(bar,text='局部增强',variable=self.enhance,command=self.invalidate)
        self.detail.pack(side='right',padx=4)
        self.track = ttk.Checkbutton(bar,text='移动字符',variable=self.moving,command=self.set_template)
        self.track.pack(side='right')
        self.track.state(['disabled'])
        tk.Label(root,textvariable=self.title,anchor='w',bg='#f1f4f6',fg='#1f3846',
                 font=('Microsoft YaHei UI',11,'bold')).pack(fill='x',padx=20,pady=(0,8))
        lower = tk.Frame(root,bg='#f1f4f6')
        lower.pack(side='bottom',fill='x',padx=16,pady=14)
        self.toggle = button(lower,'预览修复',self.compare)
        button(lower,'导出成品',self.save,True)
        button(lower,'打开成品目录',self.open_output)
        self.spinner = ttk.Progressbar(lower,mode='indeterminate',length=100)
        self.spinner.pack(side='right',padx=8)
        tk.Label(root,textvariable=self.status,bg='#f1f4f6',fg='#304d60',anchor='w',
                 font=('Microsoft YaHei UI',10)).pack(side='bottom',fill='x',padx=20,pady=(8,0))
        self.seek = ttk.Scale(root,variable=self.time,from_=0,to=1)
        self.seek.bind('<ButtonRelease-1>',self.seek_to)
        self.seek.bind('<KeyRelease>',self.seek_to)
        self.canvas = tk.Canvas(root,background='#182128',highlightthickness=0,cursor='crosshair')
        self.canvas.pack(fill='both',expand=True,padx=18)
        self.canvas.bind('<Configure>',self.draw)
        self.canvas.bind('<ButtonPress-1>',self.begin)
        self.canvas.bind('<B1-Motion>',self.drag)
        self.canvas.bind('<ButtonRelease-1>',self.finish)
        root.bind('<Control-z>',lambda e:self.undo())
        root.protocol('WM_DELETE_WINDOW',self.close)

    def close(self):
        if self.busy:
            self.status.set('正在处理，请等待完成后关闭。')
            return
        self.pool.shutdown(wait=False)
        self.root.destroy()

    def work(self, label, operation, finished):
        if self.busy:
            return
        self.busy = True
        self.status.set(label)
        self.spinner.start()
        controls = self.buttons + [self.speed,self.seek,self.detail,self.track]
        for widget in controls:
            widget.state(['disabled'])
        job = self.pool.submit(operation)
        def poll():
            if not job.done():
                self.root.after(100,poll)
                return
            self.spinner.stop()
            self.busy = False
            for widget in controls:
                widget.state(['!disabled'])
            try:
                finished(job.result())
            except Exception as error:
                self.status.set('处理失败，原文件已保留。')
                messagebox.showerror('处理失败',str(error))
            video = self.path and self.path.suffix.lower() in VIDEO
            has_model = MODEL.is_file()
            if not has_model:
                self.fast.set(True)
            if video or not has_model:
                self.speed.state(['disabled'])
            if not video:
                self.track.state(['disabled'])
        poll()

    def choose(self):
        types = ' '.join('*'+s for s in sorted(PICTURES | VIDEO))
        path = filedialog.askopenfilename(filetypes=[('图片和视频',types)])
        if path:
            self.open(Path(path))

    def open_output(self):
        if not self.path or not output_directory(self.path).is_dir():
            self.status.set('导出后，成品会保存在原文件旁的“成品”目录。')
            return
        folder = output_directory(self.path)
        if hasattr(os, 'startfile'):
            try:
                os.startfile(folder)
                return
            except OSError:
                pass
        messagebox.showinfo('成品目录', str(folder))

    def open(self, path):
        path = Path(path).resolve()
        video = path.suffix.lower() in VIDEO
        def load():
            if video:
                duration = float(probe(path)['format'].get('duration',0))
                return video_frame(path),duration
            return read_picture(path),0
        def loaded(result):
            self.frame,duration = result
            self.path = path
            self.moving.set(False)
            self.template = None
            self.time.set(0)
            self.seek.pack_forget()
            if duration:
                self.seek.configure(to=max(0,duration-0.15))
                self.seek.pack(side='bottom',fill='x',padx=18,pady=5,before=self.canvas)
            self.title.set(f'{path.name[:54]}    {self.frame.width} × {self.frame.height}')
            self.reset()
        self.work('正在打开文件…',load,loaded)

    def seek_to(self,event):
        seconds = self.time.get()
        def ready(frame):
            self.frame = frame
            self.invalidate()
        self.work('正在读取画面…',lambda:video_frame(self.path,seconds),ready)

    def draw(self,event=None):
        canvas = self.canvas
        canvas.delete('all')
        width,height = canvas.winfo_width(),canvas.winfo_height()
        if self.frame is None:
            canvas.create_text(width/2,height/2,fill='#d1dbe1',font=('Microsoft YaHei UI',14),
                               text='打开图片或视频，拖框选择修复区域')
            return
        image = self.preview or self.frame
        self.scale = min(width/image.width,height/image.height)
        size = tuple(max(1,round(dim*self.scale)) for dim in image.size)
        self.ox,self.oy = (width-size[0])//2,(height-size[1])//2
        self.photo = ImageTk.PhotoImage(image.resize(size,Image.Resampling.LANCZOS))
        canvas.create_image(self.ox,self.oy,image=self.photo,anchor='nw')
        if self.preview is None and (self.template is None or self.frame is self.template):
            for box in self.boxes:
                coords = [v*self.scale+(self.ox if i%2==0 else self.oy) for i,v in enumerate(box)]
                canvas.create_rectangle(*coords,outline='#00f5cc',width=2)

    def set_template(self):
        self.template = self.frame if self.moving.get() else None
        self.invalidate()

    def begin(self,event):
        if self.busy or self.frame is None or self.preview is not None:
            return
        if self.moving.get() and self.frame is not self.template:
            self.boxes.clear()
            self.template = self.frame
        self.anchor = (event.x,event.y)

    def drag(self,event):
        if self.anchor:
            self.canvas.delete('temp')
            self.canvas.create_rectangle(*self.anchor,event.x,event.y,outline='#ffd65e',width=2,tags='temp')

    def finish(self,event):
        if not self.anchor:
            return
        x,y = self.anchor
        self.anchor = None
        left,right = sorted(max(0,min(self.frame.width,round((v-self.ox)/self.scale))) for v in (x,event.x))
        top,bottom = sorted(max(0,min(self.frame.height,round((v-self.oy)/self.scale))) for v in (y,event.y))
        if right-left>=5 and bottom-top>=5:
            self.boxes.append((left,top,right,bottom))
        self.invalidate()

    def invalidate(self):
        self.preview = None
        self.toggle.configure(text='预览修复')
        text = f'已选 {len(self.boxes)} 处。沿目标外缘多框 2 至 4 像素。'
        if self.path and self.path.suffix.lower() in VIDEO:
            text += f'  当前 {self.time.get():.1f} 秒。'
            if self.moving.get():
                text += '紧贴字符框选，拖动进度条后点预览检查跟踪。换帧重框会替换模板。'
            else:
                text += '选区应用到全片固定位置。'
        self.status.set(text)
        self.draw()

    def reset(self):
        self.boxes.clear()
        self.invalidate()

    def undo(self):
        if self.boxes and not self.busy:
            self.boxes.pop()
            self.invalidate()

    def preset(self):
        if self.frame is not None:
            if self.template is not None and self.template is not self.frame:
                self.template = self.frame
                self.boxes.clear()
            box = corner(self.frame.size)
            if box not in self.boxes:
                self.boxes.append(box)
            self.invalidate()

    def compare(self):
        if self.preview is not None:
            self.invalidate()
            return
        if not self.boxes:
            self.status.set('请先选择修复区域。')
            return
        seconds,fast = self.time.get(),self.fast.get()
        enhance = self.enhance.get()
        def process():
            if self.path.suffix.lower() in VIDEO:
                return video_preview(self.path,seconds,self.frame.size,self.boxes,self.template,enhance)
            return repair_image(self.frame,self.boxes,fast,enhance)
        def ready(result):
            self.preview = result
            self.toggle.configure(text='查看原图')
            self.status.set('正在显示修复预览。可导出成品，或切回原图重新框选。')
            self.draw()
        self.work('正在修复选区…',process,ready)

    def save(self):
        if not self.boxes:
            self.status.set('请先选择修复区域。')
            return
        fast,enhance = self.fast.get(),self.enhance.get()
        report = {}
        def done(dest):
            msg = f'已导出到原文件旁的“成品”目录  {dest.name}'
            if self.template is not None and report:
                msg += f"   匹配 {report['hits']} / {report['count']} 帧，未命中的帧保留原画面。"
            self.status.set(msg)
        self.work('正在导出到成品目录…',lambda:export(
            self.path,self.boxes,fast,reference=self.template,enhance=enhance,report=report),done)


if __name__ == '__main__':
    root = tk.Tk()
    app = Window(root)
    if len(sys.argv)>1:
        app.open(Path(sys.argv[1]).resolve())
    root.mainloop()

