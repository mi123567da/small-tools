#include "complex.h"
#include "windows_text.h"
#include <cctype>
#include <cmath>
#include <exception>
#include <iostream>
#include <sstream>
#include <string>

using namespace std;

namespace {
void writeText(const string& text) {
    DWORD mode = 0;
    HANDLE output = GetStdHandle(STD_OUTPUT_HANDLE);
    if (GetConsoleMode(output, &mode)) {
        wstring wide = toWide(text);
        DWORD written = 0;
        WriteConsoleW(output, wide.data(), static_cast<DWORD>(wide.size()), &written, nullptr);
    } else {
        cout << text << flush;
    }
}

// 每次完整读一行。错误输入不会留在缓冲区，被下一道提示误读。
bool readLine(const string& prompt, string& line) {
    writeText(prompt);
    DWORD mode = 0;
    HANDLE input = GetStdHandle(STD_INPUT_HANDLE);
    if (!GetConsoleMode(input, &mode))
        return static_cast<bool>(getline(cin, line));

    wstring text;
    wchar_t buffer[512];
    do {
        DWORD count = 0;
        if (!ReadConsoleW(input, buffer, 512, &count, nullptr) || !count) return false;
        text.append(buffer, count);
    } while (text.back() != L'\n');
    if (text.front() == L'\x1a') return false;
    text.pop_back();
    if (!text.empty() && text.back() == L'\r') text.pop_back();
    line = toUtf8(text);
    return true;
}

bool readComplex(const string& prompt, Complex& z) {
    string line;
    while (readLine(prompt + "（实部和虚部用空格隔开，如 3 -4，直接回车返回菜单）\n", line)) {
        istringstream values(normalizeInput(line));
        values >> ws;
        if (values.eof()) return false;

        double real, imag;
        string extra;
        if (values >> real) {
            bool separated = values.peek() == ',' || isspace(values.peek());
            values >> ws;
            if (values.peek() == ',') values.get();
            if (separated && (values >> imag) && !(values >> extra)
                    && isfinite(real) && isfinite(imag)) {
                z = createComplex(real, imag);
                return true;
            }
        }
        writeText("请输入两个有限的数字，例如 3 -4 或 3，-4。\n");
    }
    return false;
}

void arithmetic(Complex a, Complex b) {
    writeText("a = " + formatComplex(a) + "\nb = " + formatComplex(b) + "\n");
    // 某一项溢出或除零时，其他运算的结果仍可查看。
    const auto show = [&](const string& label, Complex (*operation)(Complex, Complex)) {
        try {
            writeText(label + formatComplex(operation(a, b)) + "\n");
        } catch (const exception& e) {
            writeText(label + e.what() + "\n");
        }
    };
    show("a + b = ", addComplex);
    show("a - b = ", subtractComplex);
    show("a * b = ", multiplyComplex);
    show("a / b = ", divideComplex);
}
} // namespace

int main(int argc, char* argv[]) {
    if (argc == 2 && string(argv[1]) == "--gui") return desktopCalculator();
    if (argc > 1) {
        writeText("直接运行打开控制台，添加 --gui 打开桌面计算器。\n");
        return 1;
    }

    const string menu =
        "\n========== 复数计算器 ==========\n"
        "1. 两个复数的四则运算\n"
        "2. 计算含实数和复数的表达式\n"
        "3. 查看复数的实部和虚部\n"
        "4. 打开桌面计算器\n"
        "0. 退出\n请选择（0 至 4）：";
    string line;
    while (readLine(menu, line)) {
        istringstream input(normalizeInput(line));
        string choice, extra;
        if (!(input >> choice) || (input >> extra) || choice.size() != 1
                || choice[0] < '0' || choice[0] > '4') {
            writeText("请输入 0 至 4 中的一个数字。\n");
            continue;
        }
        Complex a, b;
        switch (choice[0]) {
        case '0':
            return 0;
        case '1':
            if (readComplex("第一个复数", a) && readComplex("第二个复数", b))
                arithmetic(a, b);
            break;
        case '2':
            if (!readLine("输入算式，例如 (1+2i)*(3-4i)\n", line)) return 0;
            try {
                writeText("结果 = " + formatComplex(calculate(line)) + "\n");
            } catch (const exception& e) {
                writeText(string("错误：") + e.what() + "\n");
            }
            break;
        case '3':
            if (readComplex("复数", a)) {
                writeText("实部 = " + formatComplex({realPart(a), 0}) +
                          "，虚部 = " + formatComplex({imagPart(a), 0}) + "\n");
            }
            break;
        case '4':
            if (desktopCalculator()) writeText("无法打开桌面计算器，请在 Windows 桌面中重试。\n");
            break;
        }
    }
    return 0;
}
